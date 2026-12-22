import './setup.js';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { bearer, cleanup, cookieLogin, createUser, SKIP_NO_DATABASE, uniqueEmail } from './helpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

const login = (body) => request(app).post('/api/auth/login').send(body);
const root = fileURLToPath(new URL('..', import.meta.url));

describe('login (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('valid credentials: safe profile, HttpOnly session cookie, csrf token; email is case-insensitive', async () => {
    const user = await createUser({ role: 'accountant' });
    const res = await login({ email: ` ${user.email.toUpperCase()} `, password: user.password });
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body.user).sort(), ['business_access', 'company_name', 'email', 'id', 'must_change_password', 'name', 'phone', 'role', 'status']);
    assert.equal(res.body.user.role, 'accountant');
    assert.ok(res.body.csrfToken);
    const cookie = res.headers['set-cookie'].find((line) => line.startsWith('cms_session='));
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
    assert.match(cookie, /Path=\/api/);
    assert.doesNotMatch(JSON.stringify(res.body), /password_hash|\$2[aby]\$/);
  });

  test('wrong password, unknown email and a malformed body are refused without revealing which', async () => {
    const user = await createUser();
    const wrong = await login({ email: user.email, password: 'nope-nope-nope1' });
    const unknown = await login({ email: uniqueEmail('ghost'), password: 'nope-nope-nope1' });
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.body, unknown.body);
    assert.equal(wrong.body.message, 'Invalid email address or password.');
    for (const body of [{}, { email: user.email }, { password: 'x' }, { email: { $ne: 1 }, password: 'x' }, { email: 'not-an-email', password: 'x' }, { email: user.email, password: 12345 }, { email: 'a'.repeat(200) + '@x.com', password: 'x' }]) {
      assert.equal((await login(body)).status, 400, JSON.stringify(body).slice(0, 60));
    }
  });

  test('a password longer than 72 bytes never matches by its first 72 bytes', async () => {
    const user = await createUser({ password: 'A1' + 'x'.repeat(60) });
    assert.equal((await login({ email: user.email, password: user.password })).status, 200);
    assert.equal((await login({ email: user.email, password: user.password + 'x'.repeat(40) })).status, 401);
  });

  test('inactive accounts can not sign in; a correct password gets a clear message', async () => {
    const user = await createUser();
    await pool.query("UPDATE users SET status = 'inactive' WHERE id = $1", [user.id]);
    const res = await login({ email: user.email, password: user.password });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'ACCOUNT_INACTIVE');
    assert.equal((await login({ email: user.email, password: 'wrong-wrong-1' })).status, 401);
  });

  test('an unsupported stored role is refused at sign-in', async () => {
    const user = await createUser();
    await pool.query('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check');
    await pool.query("UPDATE users SET role = 'superuser' WHERE id = $1", [user.id]);
    await pool.query("ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','project_manager','site_engineer','accountant','procurement_officer','client','vendor')) NOT VALID");
    const res = await login({ email: user.email, password: user.password });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'ROLE_UNSUPPORTED');
  });

  test('a successful login records last_login_at and an audit event; a failure is audited without the password', async () => {
    const user = await createUser();
    await login({ email: user.email, password: 'bad-bad-bad-1' });
    await login({ email: user.email, password: user.password });
    const { rows } = await pool.query('SELECT last_login_at FROM users WHERE id = $1', [user.id]);
    assert.ok(rows[0].last_login_at);
    const audit = await pool.query("SELECT event_type, detail FROM auth_audit_log WHERE target_id = $1 ORDER BY id", [user.id]);
    // the first login_success is createUser's own sign-in
    assert.deepEqual(audit.rows.map((r) => r.event_type), ['login_success', 'login_failed', 'login_success']);
    assert.doesNotMatch(JSON.stringify(audit.rows), /bad-bad-bad|Passw0rd/);
  });
});

describe('session, /auth/me and logout (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('missing, malformed, wrong-algorithm, tampered and expired tokens are all 401', async () => {
    const user = await createUser();
    const real = user.token;
    const claims = jwt.decode(real);
    const forged = [
      'Bearer garbage',
      `Bearer ${jwt.sign({ ...claims }, 'a-completely-different-secret-value-123456', { algorithm: 'HS256' })}`,
      `Bearer ${jwt.sign({}, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: -10, subject: String(user.id), jwtid: claims.jti, issuer: claims.iss, audience: claims.aud })}`,
      `Bearer ${jwt.sign({ id: user.id }, process.env.JWT_SECRET, { algorithm: 'HS256' })}`, // an old-style token with no session
      `Bearer ${real.slice(0, -3)}abc`,
    ];
    assert.equal((await request(app).get('/api/auth/me')).status, 401);
    for (const header of forged) assert.equal((await request(app).get('/api/auth/me').set('Authorization', header)).status, 401, header.slice(0, 40));
    // alg "none" must never be accepted
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: String(user.id), jti: claims.jti })).toString('base64url')}.`;
    assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${none}`)).status, 401);
  });

  test('session restoration: /auth/me with the cookie returns the verified profile and a csrf token', async () => {
    const user = await createUser({ role: 'procurement_officer' });
    const { cookie } = await cookieLogin(user);
    const res = await request(app).get('/api/auth/me').set('Cookie', cookie);
    assert.equal(res.status, 200);
    assert.equal(res.body.user.email, user.email);
    assert.equal(res.body.user.role, 'procurement_officer');
    assert.ok(res.body.csrfToken);
    assert.equal(res.headers['cache-control'], 'no-store');
  });

  test('the session ends at its stored expiry even when the token is still valid', async () => {
    const user = await createUser();
    await pool.query("UPDATE auth_sessions SET expires_at = now() - interval '1 minute' WHERE user_id = $1", [user.id]);
    assert.equal((await request(app).get('/api/auth/me').set(bearer(user))).status, 401);
  });

  test('logout revokes the server-side session: the old cookie and token stop working', async () => {
    const user = await createUser();
    const { cookie, csrf } = await cookieLogin(user);
    const out = await request(app).post('/api/auth/logout').set('Cookie', cookie).set('X-CSRF-Token', csrf);
    assert.equal(out.status, 200);
    assert.match(out.headers['set-cookie'].join(';'), /cms_session=;/);
    assert.equal((await request(app).get('/api/auth/me').set('Cookie', cookie)).status, 401);
    assert.equal((await request(app).get('/api/auth/me').set(bearer(user))).status, 200, 'a different session of the same user is unaffected');
  });

  test('logout without a valid session still succeeds (and clears the cookie)', async () => {
    const res = await request(app).post('/api/auth/logout');
    assert.equal(res.status, 200);
  });

  test('CSRF: a cookie-authenticated write without the matching token is refused; a Bearer client needs none', async () => {
    const user = await createUser({ role: 'admin' });
    const { cookie, csrf } = await cookieLogin(user);
    const body = { current_password: user.password, new_password: 'Another-Passw0rd-9' };
    assert.equal((await request(app).post('/api/auth/change-password').set('Cookie', cookie).send(body)).status, 403);
    assert.equal((await request(app).post('/api/auth/change-password').set('Cookie', cookie).set('X-CSRF-Token', 'wrong').send(body)).status, 403);
    const refused = await request(app).post('/api/auth/change-password').set('Cookie', cookie).send(body);
    assert.equal(refused.body.code, 'CSRF_INVALID');
    assert.equal((await request(app).post('/api/auth/change-password').set('Cookie', cookie).set('X-CSRF-Token', csrf).send(body)).status, 200);
    const other = await createUser();
    assert.equal((await request(app).post('/api/auth/change-password').set(bearer(other)).send({ current_password: other.password, new_password: 'Third-Passw0rd-77' })).status, 200);
  });

  test('a request from another origin is refused before any handler runs', async () => {
    const user = await createUser();
    const res = await request(app).post('/api/auth/login').set('Origin', 'https://evil.example').send({ email: user.email, password: user.password });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'ORIGIN_NOT_ALLOWED');
    assert.equal((await request(app).post('/api/auth/login').set('Origin', 'http://localhost:5173').send({ email: user.email, password: user.password })).status, 200);
  });

  test('there is no public registration endpoint', async () => {
    const res = await request(app).post('/api/auth/register').send({ name: 'x', email: uniqueEmail('reg'), password: 'Passw0rd!123' });
    assert.equal(res.status, 404);
  });
});

describe('password change (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('requires the current password, enforces the policy, and signs out every other session', async () => {
    const user = await createUser();
    const second = await request(app).post('/api/auth/login').send({ email: user.email, password: user.password });
    const send = (body) => request(app).post('/api/auth/change-password').set(bearer(user)).send(body);
    assert.equal((await send({ current_password: 'wrong-wrong-1', new_password: 'Brand-New-Pass-1' })).status, 400);
    assert.equal((await send({ current_password: user.password, new_password: user.password })).status, 400);
    for (const weak of ['short1', 'allletterspassword', '1234567890123', 'x'.repeat(80) + '1']) {
      assert.equal((await send({ current_password: user.password, new_password: weak })).status, 400, weak.slice(0, 20));
    }
    assert.equal((await send({ current_password: user.password, new_password: 'Brand-New-Pass-1' })).status, 200);
    assert.equal((await request(app).get('/api/auth/me').set(bearer(user))).status, 200, 'this session stays');
    assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${second.body.token}`)).status, 401, 'other sessions end');
    assert.equal((await login({ email: user.email, password: user.password })).status, 401);
    assert.equal((await login({ email: user.email, password: 'Brand-New-Pass-1' })).status, 200);
  });

  test('a temporary password forces a change: everything except profile, logout and change-password is blocked', async () => {
    const user = await createUser({ mustChangePassword: true });
    assert.equal((await request(app).get('/api/auth/me').set(bearer(user))).body.user.must_change_password, true);
    const blocked = await request(app).get('/api/leads').set(bearer(user));
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'PASSWORD_CHANGE_REQUIRED');
    assert.equal((await request(app).post('/api/auth/change-password').set(bearer(user)).send({ current_password: user.password, new_password: 'Chosen-By-Me-42' })).status, 200);
    assert.equal((await request(app).get('/api/leads').set(bearer(user))).status, 200);
  });
});

describe('removed development bypass (no database needed)', () => {
  test('DEV_LEAD_ACCESS can not open the lead API without a real session', () => {
    const script = "const { default: app } = await import('./app.js'); const { default: request } = await import('supertest'); const res = await request(app).get('/api/leads'); console.log(res.status);";
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: root,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, NODE_ENV: 'development', JWT_SECRET: 'x'.repeat(40), DB_NAME: 'x', DB_HOST: 'localhost', DEV_LEAD_ACCESS: 'true', DEV_ACCESS_EMAIL: 'dev@localhost' },
    });
    assert.equal(run.stdout.trim().split('\n').pop(), '401', run.stderr);
  });
});
