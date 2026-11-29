import supertest from 'supertest';
import { createHash } from 'crypto';
import { buildServer } from '../src/server';
import { config } from '../src/config/env';

const auth = { Authorization: `Bearer ${config.GATEWAY_AUTH_TOKEN}` };
const lookup = (n: string) => createHash('sha256').update(`sonora-backup-v1:${n}`).digest('hex');

const backup = (phone: string, authKey: string) => ({
  lookup: lookup(phone),
  salt: 'c2FsdHNhbHRzYWx0c2FsdA==',
  authKey,
  serverShare: 'c2VydmVyLXNoYXJlLTMyLWJ5dGVzLWxvbmctLS0tLS0=',
  ciphertext: 'ZW5jcnlwdGVkLXdhbGxldA==',
  nonce: 'bm9uY2Utbm9uY2U=',
  version: 1,
});

describe('PIN backup endpoints', () => {
  let app: any;
  let req: any;

  beforeAll(async () => {
    app = buildServer();
    await app.ready();
    req = supertest(app.server);
  });

  afterAll(async () => {
    await app.close();
  });

  test('saves a backup and recovers it with the right proof', async () => {
    const save = await req.post('/v1/backup').set(auth).send(backup('2348000000001', 'YXV0aC1rZXktb25l'));
    expect(save.status).toBe(200);

    const salt = await req.post('/v1/backup/salt').set(auth).send({ lookup: lookup('2348000000001') });
    expect(salt.body.salt).toBe('c2FsdHNhbHRzYWx0c2FsdA==');

    const rec = await req
      .post('/v1/backup/recover')
      .set(auth)
      .send({ lookup: lookup('2348000000001'), authKey: 'YXV0aC1rZXktb25l' });
    expect(rec.status).toBe(200);
    expect(rec.body.ciphertext).toBe('ZW5jcnlwdGVkLXdhbGxldA==');
    expect(rec.body.serverShare).toBe('c2VydmVyLXNoYXJlLTMyLWJ5dGVzLWxvbmctLS0tLS0=');
  });

  test('unknown numbers get a stable fake salt and the same answer as a wrong PIN', async () => {
    const a = await req.post('/v1/backup/salt').set(auth).send({ lookup: lookup('999') });
    const b = await req.post('/v1/backup/salt').set(auth).send({ lookup: lookup('999') });
    expect(a.body.salt).toBe(b.body.salt);
    const rec = await req.post('/v1/backup/recover').set(auth).send({ lookup: lookup('999'), authKey: 'eA==' });
    expect(rec.status).toBe(401);
    expect(rec.body.error).toBe('WRONG_PIN');
  });

  test('5 wrong PINs lock the backup, and even the right PIN waits', async () => {
    await req.post('/v1/backup').set(auth).send(backup('2348000000002', 'cmlnaHQtcGlu'));
    for (let i = 1; i <= 4; i++) {
      const r = await req.post('/v1/backup/recover').set(auth).send({ lookup: lookup('2348000000002'), authKey: 'd3Jvbmc=' });
      expect(r.status).toBe(401);
      expect(r.body.attemptsBeforeLock).toBe(5 - i);
    }
    const fifth = await req.post('/v1/backup/recover').set(auth).send({ lookup: lookup('2348000000002'), authKey: 'd3Jvbmc=' });
    expect(fifth.status).toBe(423);
    expect(fifth.body.retryAfterSeconds).toBeGreaterThan(800);

    const right = await req.post('/v1/backup/recover').set(auth).send({ lookup: lookup('2348000000002'), authKey: 'cmlnaHQtcGlu' });
    expect(right.status).toBe(423);
  });

  test("knowing a phone number is not enough to overwrite someone's backup", async () => {
    await req.post('/v1/backup').set(auth).send(backup('2348000000003', 'b3JpZ2luYWw='));
    const attack = await req.post('/v1/backup').set(auth).send(backup('2348000000003', 'YXR0YWNrZXI='));
    expect(attack.status).toBe(409);
    const wrongCurrent = await req
      .post('/v1/backup')
      .set(auth)
      .send({ ...backup('2348000000003', 'bmV3'), currentAuthKey: 'Z3Vlc3M=' });
    expect(wrongCurrent.status).toBe(401);
    const owner = await req
      .post('/v1/backup')
      .set(auth)
      .send({ ...backup('2348000000003', 'bmV3'), currentAuthKey: 'b3JpZ2luYWw=' });
    expect(owner.status).toBe(200);
  });

  test('requires the gateway token and validates input', async () => {
    const noToken = await req.post('/v1/backup/salt').send({ lookup: lookup('1') });
    expect(noToken.status).toBe(401);
    const bad = await req.post('/v1/backup/salt').set(auth).send({ lookup: 'not-a-hash' });
    expect(bad.status).toBe(400);
  });
});
