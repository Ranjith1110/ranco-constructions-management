import './setup.js';
process.env.AUTH_RATE_LIMIT_MAX = '3';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import request from 'supertest';
const { default: app } = await import('../app.js');
const { closePool } = await import('../config/db.js');

after(closePool);

test('credential endpoints are rate limited (429) while health stays unlimited', async () => {
  const statuses = [];
  for (let i = 0; i < 5; i += 1) statuses.push((await request(app).post('/api/auth/login').send({})).status);
  assert.deepEqual(statuses, [400, 400, 400, 429, 429]);
  const limited = await request(app).post('/api/auth/change-password').send({});
  assert.equal(limited.status, 429, 'change-password shares the credential limiter');
  assert.deepEqual(limited.body, { message: 'Too many attempts, please try again later' });
  for (let i = 0; i < 6; i += 1) assert.equal((await request(app).get('/api/health')).status, 200);
});
