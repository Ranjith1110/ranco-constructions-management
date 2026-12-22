import './setup.js';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SKIP_NO_DATABASE } from './helpers.js';
import { closePool } from '../config/db.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const freePort = () =>
  new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

function launch(env = {}) {
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, ...env } });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  const waitFor = (pattern, ms = 8000) =>
    new Promise((resolve, reject) => {
      const started = Date.now();
      const timer = setInterval(() => {
        if (pattern.test(output)) (clearInterval(timer), resolve());
        else if (Date.now() - started > ms) (clearInterval(timer), child.kill('SIGKILL'), reject(new Error(`timeout waiting for ${pattern}\n${output}`)));
      }, 40);
    });
  return { child, exited, waitFor, output: () => output };
}

describe('process lifecycle (spawns the real server.js)', () => {
  test('importing app.js does not open a port', async () => {
    await import('../app.js');
    await closePool();
    assert.ok(true, 'the test process would hang or conflict if importing started a listener');
  });

  test('fails fast with exit code 1 when PostgreSQL is unreachable (no hang, no secrets printed)', async () => {
    const port = await freePort();
    const server = launch({ PORT: String(port), DB_HOST: '127.0.0.1', DB_PORT: '1', DB_PASSWORD: 'leaky-secret-value', DB_CONNECTION_TIMEOUT_MS: '500' });
    assert.equal(await server.exited, 1);
    assert.match(server.output(), /Failed to start server/);
    assert.doesNotMatch(server.output(), /leaky-secret-value/);
  });
});

describe('process lifecycle with a real database', { skip: SKIP_NO_DATABASE || process.platform === 'win32' }, () => {
  test('starts, serves, shuts down gracefully on SIGTERM (exit 0) and releases the port', async () => {
    const port = await freePort();
    const server = launch({ PORT: String(port), HOST: '127.0.0.1' });
    await server.waitFor(/Server running on/);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/health/ready`)).status, 200);
    server.child.kill('SIGTERM');
    assert.equal(await server.exited, 0);
    assert.match(server.output(), /Shutdown complete/);
    await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`));
  });

  test('exits 1 when the port is already in use', async () => {
    const port = await freePort();
    const blocker = net.createServer().listen(port, '127.0.0.1');
    await new Promise((resolve) => blocker.once('listening', resolve));
    const server = launch({ PORT: String(port), HOST: '127.0.0.1' });
    const code = await server.exited;
    blocker.close();
    assert.equal(code, 1);
    assert.match(server.output(), /EADDRINUSE|address already in use/i);
  });
});
