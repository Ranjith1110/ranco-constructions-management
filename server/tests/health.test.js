import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { SKIP_NO_DATABASE } from './helpers.js';

after(closePool);

describe('health endpoints', () => {
  test('GET /api/health keeps its { status, timestamp } contract and does not need the database', async (t) => {
    const query = t.mock.method(pool, 'query', async () => assert.fail('liveness must not query the database'));
    const res = await request(app).get('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.equal(new Date(res.body.timestamp).toISOString(), res.body.timestamp);
    assert.equal(query.mock.callCount(), 0);
  });

  test('GET /api/health/ready is 503 (never falsely healthy) and leaks nothing when the database fails [mocked]', async (t) => {
    t.mock.method(pool, 'query', async () => {
      throw Object.assign(new Error('password authentication failed for user "vasantha_admin" at 10.2.3.4'), { code: '28P01' });
    });
    const res = await request(app).get('/api/health/ready');
    assert.equal(res.status, 503);
    assert.equal(res.body.status, 'unavailable');
    assert.doesNotMatch(JSON.stringify(res.body), /vasantha_admin|10\.2\.3\.4|password/);
  });

  test('GET /api/health/ready is 200 against the real test database', { skip: SKIP_NO_DATABASE }, async () => {
    const res = await request(app).get('/api/health/ready');
    assert.equal(res.status, 200);
    assert.equal(res.body.database, 'connected');
  });
});
