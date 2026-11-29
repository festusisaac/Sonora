import supertest from 'supertest';
import { buildServer } from '../src/server';
import { config } from '../src/config/env';
import { GeminiGatewayClient } from '../src/services/gemini/geminiClient';

describe('Gateway audit fixes', () => {
  let app: any;

  beforeAll(async () => {
    app = buildServer();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  test('TTS stream no longer accepts the token in the query string', async () => {
    const res = await supertest(app.server).get(
      `/v1/tts/stream?text=Hello&token=${encodeURIComponent(config.GATEWAY_AUTH_TOKEN)}`
    );
    expect(res.status).toBe(401);
  });

  test('chat accepts tool messages with a name', async () => {
    const res = await supertest(app.server)
      .post('/v1/ai/chat')
      .set('Authorization', `Bearer ${config.GATEWAY_AUTH_TOKEN}`)
      .send({
        messages: [
          { role: 'user', content: 'who are my contacts' },
          { role: 'tool', content: '{"count":0}', toolCallId: 'c1', name: 'listContacts' },
        ],
      });
    expect(res.status).toBe(200);
  });

  test('fallback never creates a wallet for "create a contact" or when a wallet exists', () => {
    const client = new GeminiGatewayClient() as any;
    const contact = client.generateFallbackResponse({
      messages: [{ role: 'user', content: 'create a contact for Amina' }],
    });
    expect(contact.toolCalls?.[0]?.name).not.toBe('createWallet');

    const existing = client.generateFallbackResponse({
      messages: [{ role: 'user', content: 'create a new wallet' }],
      context: { hasWallet: true },
    });
    expect(existing.toolCalls?.[0]?.name).not.toBe('createWallet');

    const fresh = client.generateFallbackResponse({
      messages: [{ role: 'user', content: 'create a new wallet' }],
      context: { hasWallet: false },
    });
    expect(fresh.toolCalls?.[0]?.name).toBe('createWallet');
  });

  test('tool results are passed to Gemini as labelled context and history starts with the user', () => {
    const client = new GeminiGatewayClient() as any;
    const contents = client.buildContents({
      messages: [
        { role: 'assistant', content: 'Welcome' },
        { role: 'user', content: 'list contacts' },
        { role: 'tool', content: '{"count":1}', name: 'listContacts' },
        { role: 'assistant', content: 'You have 1 contact.' },
      ],
    });
    expect(contents[0].role).toBe('user');
    expect(contents[0].parts.map((p: any) => p.text).join(' ')).toContain('[Tool result from listContacts]');
    expect(contents[1].role).toBe('model');
  });
});

describe('Passkey domain verification', () => {
  let app: any;
  beforeAll(async () => {
    app = buildServer();
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  test('serves assetlinks.json publicly with the credential-manager relation', async () => {
    const res = await supertest(app.server).get('/.well-known/assetlinks.json');
    expect(res.status).toBe(200);
    expect(res.body[0].relation).toContain('delegate_permission/common.get_login_creds');
    expect(res.body[0].target.package_name).toBe('com.sonora.wallet');
  });

  test('serves apple-app-site-association publicly', async () => {
    const res = await supertest(app.server).get('/.well-known/apple-app-site-association');
    expect(res.status).toBe(200);
    expect(res.body.webcredentials).toBeDefined();
  });
});
