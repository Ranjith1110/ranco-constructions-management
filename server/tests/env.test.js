import './setup.js';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const probe = (overrides) => {
  const base = { PATH: process.env.PATH, NODE_ENV: 'development', JWT_SECRET: 'x'.repeat(40), DB_NAME: 'whatever' };
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', "const { env } = await import('./config/env.js'); console.log(JSON.stringify({ origin: env.frontendOrigin, port: env.port }))"], {
    cwd: root,
    env: { ...base, ...overrides },
    encoding: 'utf8',
  });
  return { status: result.status, out: result.stdout, err: result.stderr };
};

describe('config/env.js (each case runs in a fresh process)', () => {
  test('accepts valid configuration and normalises FRONTEND_URL trailing slash', () => {
    const run = probe({ FRONTEND_URL: 'http://localhost:5173/', PORT: '6000' });
    assert.equal(run.status, 0, run.err);
    assert.deepEqual(JSON.parse(run.out), { origin: 'http://localhost:5173', port: 6000 });
  });

  test('missing JWT_SECRET fails with a clear message', () => {
    const run = probe({ JWT_SECRET: '' });
    assert.notEqual(run.status, 0);
    assert.match(run.err, /JWT_SECRET is required/);
  });

  test('production refuses weak secrets and missing database settings', () => {
    const run = probe({ NODE_ENV: 'production', JWT_SECRET: 'short', DB_PASSWORD: '' });
    assert.notEqual(run.status, 0);
    assert.match(run.err, /at least 32 characters/);
    assert.match(run.err, /DB_PASSWORD is required in production/);
  });

  test('a short JWT secret is refused in every environment, with the way to generate a strong one', () => {
    for (const nodeEnv of ['development', 'production']) {
      const run = probe({ NODE_ENV: nodeEnv, JWT_SECRET: 'sixteen-chars-xx', DB_HOST: 'h', DB_USER: 'u', DB_PASSWORD: 'p' });
      assert.notEqual(run.status, 0, nodeEnv);
      assert.match(run.err, /JWT_SECRET must be at least 32 characters/);
      assert.doesNotMatch(run.err, /sixteen-chars-xx/);
    }
  });

  test('JWT_EXPIRES_IN must be a sensible duration', () => {
    for (const bad of ['soon', '0m', '90d', '12']) assert.match(probe({ JWT_EXPIRES_IN: bad }).err, /JWT_EXPIRES_IN must look like/, bad);
    assert.equal(probe({ JWT_EXPIRES_IN: '12h' }).status, 0);
  });

  test('the removed DEV_LEAD_ACCESS switch is ignored and flagged as obsolete', () => {
    const run = probe({ DEV_LEAD_ACCESS: 'true', DEV_ACCESS_EMAIL: 'dev@localhost' });
    assert.equal(run.status, 0, run.err);
    assert.match(run.err, /obsolete and ignored/);
  });

  test('test mode refuses a database whose name does not end in _test', () => {
    const run = probe({ NODE_ENV: 'test', DB_NAME: 'vasantha_construction_management' });
    assert.notEqual(run.status, 0);
    assert.match(run.err, /must end with "_test"/);
  });

  test('invalid numeric values are reported without echoing secrets', () => {
    const run = probe({ PORT: 'abc', DB_PASSWORD: 'super-secret-password' });
    assert.notEqual(run.status, 0);
    assert.match(run.err, /PORT must be an integer/);
    assert.doesNotMatch(run.err, /super-secret-password/);
  });
});
