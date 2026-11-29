import http from 'http';
import supertest from 'supertest';
import handler from '../src/vercel';
import { config } from '../src/config/env';

describe('Vercel serverless entry', () => {
  const server = http.createServer((req, res) => void handler(req, res));

  afterAll(() => {
    server.close();
    delete process.env.VERCEL_ENV;
  });

  test('serves the gateway routes through the serverless handler', async () => {
    const health = await supertest(server).get('/v1/health');
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('ok');

    const links = await supertest(server).get('/.well-known/assetlinks.json');
    expect(links.status).toBe(200);
    expect(links.body[0].target.package_name).toBe('com.sonora.wallet');
  });

  test('POST bodies and auth work through the handler', async () => {
    const noAuth = await supertest(server).post('/v1/ai/chat').send({ messages: [{ role: 'user', content: 'hi' }] });
    expect(noAuth.status).toBe(401);
    const ok = await supertest(server)
      .post('/v1/ai/chat')
      .set('Authorization', `Bearer ${config.GATEWAY_AUTH_TOKEN}`)
      .send({ messages: [{ role: 'user', content: 'what is my balance' }] });
    expect(ok.status).toBe(200);
  });

  test('refuses production traffic while the public development token is still set', async () => {
    process.env.VERCEL_ENV = 'production';
    const res = await supertest(server).get('/v1/health');
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('GATEWAY_NOT_CONFIGURED');
    delete process.env.VERCEL_ENV;
  });
});
