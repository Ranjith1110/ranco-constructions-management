import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import { closePool } from '../config/db.js';

after(closePool);

describe('HTTP behaviour that needs no database', () => {
  test('malformed JSON returns 400 (was 500) without stack traces or file paths', async () => {
    const res = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { message: 'Request body contains malformed JSON' });
  });

  test('oversized body returns 413', async () => {
    const res = await request(app).post('/api/auth/login').send({ blob: 'x'.repeat(300 * 1024) });
    assert.equal(res.status, 413);
    assert.deepEqual(res.body, { message: 'Request payload is too large' });
  });

  test('unknown routes return 404 without a stack trace', async () => {
    const res = await request(app).get('/api/nope?token=secret');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { message: 'Route not found - /api/nope' });
  });

  test('login with non-string credentials returns 400 (was 500)', async () => {
    for (const body of [{ email: 123, password: 'x' }, { email: { $ne: null }, password: 'x' }, { email: 'a@b.co', password: ['x'] }]) {
      const res = await request(app).post('/api/auth/login').send(body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
  });

  test('invalid ids return 400 instead of reaching PostgreSQL', async () => {
    for (const path of ['/api/projects/abc', '/api/projects/0', '/api/projects/99999999999', '/api/leads/1.5', '/api/finance/x', '/api/procurement/-1']) {
      const res = await request(app).get(path);
      assert.equal(res.status, 400, path);
      assert.doesNotMatch(JSON.stringify(res.body), /invalid input syntax|SQL|stack/i);
    }
  });

  test('protected routes require a valid token (401), never leak details', async () => {
    assert.equal((await request(app).get('/api/projects')).status, 401);
    assert.equal((await request(app).get('/api/projects').set('Authorization', 'Bearer not.a.jwt')).status, 401);
    assert.equal((await request(app).get('/api/dashboard').set('Authorization', 'Basic abc')).status, 401);
  });

  test('tokens using alg "none" or a different secret are rejected', async () => {
    const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ id: 1, role: 'admin' })}.`;
    assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${unsigned}`)).status, 401);
    const { default: jwt } = await import('jsonwebtoken');
    const forged = jwt.sign({ id: 1, role: 'admin' }, 'some-other-secret-value-0123456789abcdef');
    assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${forged}`)).status, 401);
  });
});

describe('security headers and CORS', () => {
  test('helmet headers are present and X-Powered-By is gone (was exposed)', async () => {
    const res = await request(app).get('/api/health');
    assert.equal(res.headers['x-powered-by'], undefined);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.ok(res.headers['strict-transport-security']);
  });

  test('only the configured frontend origin is allowed', async () => {
    const allowed = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    assert.equal(allowed.headers['access-control-allow-origin'], 'http://localhost:5173');
    // With a single configured origin the server always answers with THAT origin; the browser then
    // blocks any page whose origin differs. The foreign origin is never echoed back and never '*'.
    const denied = await request(app).get('/api/health').set('Origin', 'http://evil.example');
    assert.equal(denied.headers['access-control-allow-origin'], 'http://localhost:5173');
    assert.notEqual(denied.headers['access-control-allow-origin'], '*');
    const preflight = await request(app).options('/api/projects').set('Origin', 'http://localhost:5173').set('Access-Control-Request-Method', 'PUT');
    assert.equal(preflight.status, 204);
  });
});
