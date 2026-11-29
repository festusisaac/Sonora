import type { IncomingMessage, ServerResponse } from 'http';
import { buildServer } from './server';
import { config, DEFAULT_DEV_TOKEN } from './config/env';

/**
 * Vercel entry point.
 *
 * Vercel runs the gateway as a serverless function: every request (all paths are
 * rewritten to /api by vercel.json) is handed to the same Fastify app the tests and
 * Render use. The app is built once per warm instance and reused.
 */
const app = buildServer();
const ready = app.ready();

function misconfigured(res: ServerResponse, message: string): void {
  res.statusCode = 503;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ statusCode: 503, error: 'GATEWAY_NOT_CONFIGURED', message }));
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Never serve production traffic with the public development token
  if (process.env.VERCEL_ENV === 'production' && config.GATEWAY_AUTH_TOKEN === DEFAULT_DEV_TOKEN) {
    misconfigured(res, 'Set GATEWAY_AUTH_TOKEN in the Vercel project settings.');
    return;
  }
  await ready;
  app.server.emit('request', req, res);
}
