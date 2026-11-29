import { FastifyRequest, FastifyReply } from 'fastify';
import { timingSafeEqual } from 'crypto';
import { config } from '../config/env';

/** Endpoints that intentionally expose no data and need no token. */
const PUBLIC_PATHS = new Set([
  '/v1/health',
  '/v1/ai/status',
  '/v1/tts/status',
  // Passkey domain verification files must be public
  '/.well-known/assetlinks.json',
  '/.well-known/apple-app-site-association',
]);

function tokensMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Authentication middleware for SONORA AI Gateway.
 * Accepts `Authorization: Bearer <token>` or `x-sonora-auth-token` headers only.
 * Tokens are never accepted in query strings (they would end up in access logs).
 */
export async function authenticateRequest(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<FastifyReply | void> {
  const path = request.url.split('?')[0];
  if (PUBLIC_PATHS.has(path)) {
    return;
  }

  const authHeader = request.headers.authorization;
  const customHeader = request.headers['x-sonora-auth-token'];

  let token: string | undefined;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.substring(7).trim();
  } else if (typeof customHeader === 'string') {
    token = customHeader.trim();
  }

  if (!token || !tokensMatch(token, config.GATEWAY_AUTH_TOKEN)) {
    return reply.status(401).send({
      statusCode: 401,
      error: 'Unauthorized',
      message: 'UNAUTHORIZED: Valid client authorization token required.',
    });
  }
}
