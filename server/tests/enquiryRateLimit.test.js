import './setup.js';
process.env.ENQUIRY_RATE_LIMIT_MAX = '3';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import request from 'supertest';
const { default: app } = await import('../app.js');
const { closePool } = await import('../config/db.js');

after(closePool);

test('the public enquiry endpoint is rate limited per client (429) while other routes are unaffected', async () => {
  const statuses = [];
  for (let i = 0; i < 5; i += 1) statuses.push((await request(app).post('/api/public/enquiries').send({})).status);
  assert.deepEqual(statuses, [400, 400, 400, 429, 429]);
  const limited = await request(app).post('/api/public/enquiries').send({});
  assert.match(limited.body.message, /Too many/);
  assert.equal((await request(app).get('/api/health')).status, 200);
});
