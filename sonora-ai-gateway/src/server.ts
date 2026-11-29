import fastify, { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import { config, getSafeConfig, DEFAULT_DEV_TOKEN } from './config/env';
import { authenticateRequest } from './middleware/auth';
import { GeminiGatewayClient } from './services/gemini/geminiClient';
import { ElevenLabsClient } from './services/tts/elevenLabsClient';
import { PinBackupService } from './services/backup/pinBackupService';
import { BackupStore, MemoryBackupStore, PostgresBackupStore } from './services/backup/backupStore';
import {
  GatewayChatRequest,
  GatewayHealthResponse,
  GatewayStatusResponse,
} from './types/gateway.types';

const chatRequestSchema = z.object({
  messages: z.array(
    z.object({
      role: z.enum(['user', 'assistant', 'tool']),
      content: z.string(),
      toolCallId: z.string().optional(),
      name: z.string().max(64).optional(),
    })
  ).min(1, 'At least one message is required'),
  tools: z.array(z.any()).optional(),
  context: z.record(z.any()).optional(),
});

const ttsRequestSchema = z.object({
  text: z.string().min(1, 'Text is required').max(2000, 'Text exceeds 2000 characters limit'),
  voiceId: z.string().optional(),
});

const b64 = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9+/=_-]+$/);
const lookupSchema = z.string().regex(/^[a-f0-9]{64}$/);

const backupSaltSchema = z.object({ lookup: lookupSchema });
const backupSaveSchema = z.object({
  lookup: lookupSchema,
  salt: b64(64),
  authKey: b64(128),
  serverShare: b64(128),
  ciphertext: b64(4096),
  nonce: b64(64),
  version: z.number().int().min(1).max(10),
  currentAuthKey: b64(128).optional(),
});
const backupProofSchema = z.object({ lookup: lookupSchema, authKey: b64(128) });

/** PIN backup needs Postgres + a server-only pepper; tests use an in-memory store. */
function createBackupService(): PinBackupService | null {
  const isTest = process.env.NODE_ENV === 'test';
  let store: BackupStore | null = null;
  if (config.DATABASE_URL) store = new PostgresBackupStore(config.DATABASE_URL);
  else if (isTest) store = new MemoryBackupStore();
  const pepper = config.BACKUP_PEPPER || (isTest ? 'test-only-pepper-0123456789abcdefghijklmnop' : '');
  if (!store || !pepper) return null;
  return new PinBackupService(store, pepper);
}

export function buildServer(): FastifyInstance {
  const app = fastify({
    logger: false,
    bodyLimit: 1048576, // 1MB payload limit
  });

  // CORS Configuration
  app.register(cors, {
    origin: true,
    methods: ['GET', 'POST'],
  });

  // Per-client Rate Limiting
  app.register(rateLimit, {
    max: config.RATE_LIMIT_MAX,
    timeWindow: config.RATE_LIMIT_WINDOW_MS,
    errorResponseBuilder: () => ({
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'RATE_LIMIT_EXCEEDED: Too many AI requests. Please wait a moment.',
    }),
  });

  const geminiClient = new GeminiGatewayClient();
  const elevenLabsClient = new ElevenLabsClient();

  // Authentication Hook for /v1/ai and /v1/tts routes
  app.addHook('onRequest', authenticateRequest);

  // Health endpoint
  app.get('/v1/health', async (): Promise<GatewayHealthResponse> => {
    return {
      status: 'ok',
      service: 'sonora-ai-gateway',
      timestamp: Date.now(),
      uptime: process.uptime(),
    };
  });

  // ---------------------------------------------------------------- PIN backup
  const backups = createBackupService();
  const backupUnavailable = (reply: any) =>
    reply.status(503).send({
      statusCode: 503,
      error: 'BACKUP_UNAVAILABLE',
      message: 'PIN backup is not configured on this gateway.',
    });
  // Strict per-IP limits on top of the per-backup lockout
  const strict = { config: { rateLimit: { max: 10, timeWindow: 60_000 } } };

  app.post('/v1/backup/salt', strict, async (request, reply) => {
    if (!backups) return backupUnavailable(reply);
    const parsed = backupSaltSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ statusCode: 400, error: 'Bad Request', message: 'Invalid request' });
    return reply.send({ salt: await backups.getSalt(parsed.data.lookup) });
  });

  app.post('/v1/backup', strict, async (request, reply) => {
    if (!backups) return backupUnavailable(reply);
    const parsed = backupSaveSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ statusCode: 400, error: 'Bad Request', message: 'Invalid request' });
    const res = await backups.save(parsed.data);
    if (res.ok) return reply.send({ ok: true });
    if (res.reason === 'EXISTS') return reply.status(409).send({ error: 'BACKUP_EXISTS' });
    if (res.reason === 'LOCKED') return reply.status(423).send({ error: 'LOCKED', retryAfterSeconds: res.retryAfterSeconds });
    return reply.status(401).send({ error: 'WRONG_PIN' });
  });

  app.post('/v1/backup/recover', strict, async (request, reply) => {
    if (!backups) return backupUnavailable(reply);
    const parsed = backupProofSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ statusCode: 400, error: 'Bad Request', message: 'Invalid request' });
    const res = await backups.recover(parsed.data.lookup, parsed.data.authKey);
    if (res.ok) return reply.send(res);
    if (res.reason === 'LOCKED') return reply.status(423).send({ error: 'LOCKED', retryAfterSeconds: res.retryAfterSeconds });
    return reply.status(401).send({ error: 'WRONG_PIN', attemptsBeforeLock: res.attemptsBeforeLock });
  });

  app.post('/v1/backup/delete', strict, async (request, reply) => {
    if (!backups) return backupUnavailable(reply);
    const parsed = backupProofSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ statusCode: 400, error: 'Bad Request', message: 'Invalid request' });
    const res = await backups.remove(parsed.data.lookup, parsed.data.authKey);
    if (res.ok) return reply.send({ ok: true });
    if (res.reason === 'LOCKED') return reply.status(423).send({ error: 'LOCKED', retryAfterSeconds: res.retryAfterSeconds });
    return reply.status(401).send({ error: 'WRONG_PIN' });
  });

  // Passkeys: Android Digital Asset Links — lets SONORA use passkeys for this domain
  app.get('/.well-known/assetlinks.json', async (_request, reply) => {
    const fingerprints = config.ANDROID_CERT_SHA256.split(',')
      .map((f) => f.trim())
      .filter(Boolean);
    return reply.header('Content-Type', 'application/json').send([
      {
        relation: [
          'delegate_permission/common.handle_all_urls',
          'delegate_permission/common.get_login_creds',
        ],
        target: {
          namespace: 'android_app',
          package_name: config.ANDROID_PACKAGE_NAME,
          sha256_cert_fingerprints: fingerprints,
        },
      },
    ]);
  });

  // Passkeys: Apple associated domains (iOS)
  app.get('/.well-known/apple-app-site-association', async (_request, reply) => {
    const apps = config.APPLE_APP_ID ? [config.APPLE_APP_ID] : [];
    return reply.header('Content-Type', 'application/json').send({ webcredentials: { apps } });
  });

  // Provider status endpoint (safe: zero secrets exposed)
  app.get('/v1/ai/status', async (): Promise<GatewayStatusResponse> => {
    return {
      provider: 'gemini',
      model: config.GEMINI_MODEL,
      configured: geminiClient.isConfigured(),
    };
  });

  // TTS status endpoint
  app.get('/v1/tts/status', async () => {
    return {
      provider: 'elevenlabs',
      configured: elevenLabsClient.isConfigured(),
      defaultVoiceId: config.ELEVENLABS_VOICE_ID,
    };
  });

  // TTS synthesize endpoint (returns MP3 stream)
  app.post('/v1/tts/synthesize', async (request, reply) => {
    const parseResult = ttsRequestSchema.safeParse(request.body);
    if (!parseResult.success) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Invalid TTS request payload',
        details: parseResult.error.format(),
      });
    }

    try {
      const audioBuffer = await elevenLabsClient.synthesize(parseResult.data.text, {
        voiceId: parseResult.data.voiceId,
      });

      return reply
        .header('Content-Type', 'audio/mpeg')
        .header('Content-Length', audioBuffer.length)
        .header('Accept-Ranges', 'bytes')
        .send(audioBuffer);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'ElevenLabs TTS synthesis failed';
      return reply.status(502).send({
        statusCode: 502,
        error: 'Bad Gateway',
        message,
      });
    }
  });

  // Direct audio stream endpoint for native audio players
  app.get('/v1/tts/stream', async (request, reply) => {
    // Authenticated by the onRequest hook via the Authorization header (never a query token)
    const query = request.query as { text?: string; voiceId?: string };

    if (query.text && query.text.length > 2000) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'text exceeds 2000 characters limit',
      });
    }

    if (!query.text || query.text.trim().length === 0) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'text query parameter is required',
      });
    }

    try {
      const audioBuffer = await elevenLabsClient.synthesize(query.text, {
        voiceId: query.voiceId,
      });

      return reply
        .header('Content-Type', 'audio/mpeg')
        .header('Content-Length', audioBuffer.length)
        .header('Accept-Ranges', 'bytes')
        .send(audioBuffer);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'ElevenLabs TTS synthesis failed';
      return reply.status(502).send({
        statusCode: 502,
        error: 'Bad Gateway',
        message,
      });
    }
  });

  // Chat completions endpoint
  app.post('/v1/ai/chat', async (request, reply) => {
    const parseResult = chatRequestSchema.safeParse(request.body);
    if (!parseResult.success) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Invalid request payload format',
        details: parseResult.error.format(),
      });
    }

    try {
      // Privacy: never log what the user said (financial conversations). Metadata only.
      console.log(
        `[Gateway] /v1/ai/chat screen=${String(parseResult.data.context?.currentScreen || '/')} turns=${parseResult.data.messages.length}`
      );
      const response = await geminiClient.generateChatResponse(
        parseResult.data as GatewayChatRequest
      );
      return reply.send(response);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Internal AI gateway processing error';
      return reply.status(500).send({
        statusCode: 500,
        error: 'Internal Server Error',
        message: 'AI Provider communication error. Please try again or use offline commands.',
      });
    }
  });

  // Global error handler: sanitizes errors and prevents internal secret leakage
  app.setErrorHandler((error, request, reply) => {
    reply.status(error.statusCode || 500).send({
      statusCode: error.statusCode || 500,
      error: error.name || 'Internal Error',
      message: error.message || 'An unexpected error occurred.',
    });
  });

  return app;
}

// Start server when executed directly
if (require.main === module) {
  if (config.GATEWAY_AUTH_TOKEN === DEFAULT_DEV_TOKEN) {
    console.warn(
      '[Gateway] WARNING: GATEWAY_AUTH_TOKEN is the public development default. Set a secret value (and the same EXPO_PUBLIC_AI_GATEWAY_TOKEN in the app build) before deploying.'
    );
    if (process.env.NODE_ENV === 'production') {
      console.error('[Gateway] Refusing to start in production with the default token.');
      process.exit(1);
    }
  }
  const server = buildServer();
  server.listen({ port: config.PORT, host: config.HOST }, (err, address) => {
    if (err) {
      console.error('Failed to start SONORA AI Gateway:', err);
      process.exit(1);
    }
    console.log(`SONORA AI Gateway running at ${address}`);
  });
}
