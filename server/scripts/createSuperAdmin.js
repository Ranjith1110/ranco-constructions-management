// The only way to create a Super Admin. Run it yourself, from the server folder: `npm run create:super-admin`.
//   - asks for name and email in the terminal; the password is typed hidden twice, never put on the command line or in logs,
//   - applies the normal password policy and bcrypt helper, and refuses an email that already has an account,
//   - shows which database it will write to; a hosted one is refused unless you add `--allow-remote`,
//   - refuses when an active Super Admin already exists (add `--allow-additional` to create another one),
//   - never changes an existing account, and never prints a password, hash or token.
import readline from 'node:readline';
import { env } from '../config/env.js';
import pool from '../config/db.js';
import { SUPER_ADMIN_ROLE } from '../config/roles.js';
import { initSchema } from '../models/initSchema.js';
import * as authModel from '../models/authModel.js';
import { isEmail } from '../middleware/validateMiddleware.js';
import { hashPassword, passwordProblem } from '../utils/passwords.js';

const allowAdditional = process.argv.includes('--allow-additional');
const allowRemote = process.argv.includes('--allow-remote');
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

const ask = (question) => new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => { rl.close(); resolve(answer.trim()); });
});

// Reads a line without echoing the characters.
const askHidden = (question) => new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (text) => { if (text.startsWith(question) || text === '\r\n' || text === '\n') rl.output.write(text); };
    rl.question(question, (answer) => { rl.close(); resolve(answer); });
});

try {
    if (!process.stdin.isTTY) throw new Error('Run this from an interactive terminal so the password can be typed hidden.');

    const host = String(env.db.host ?? '');
    const isLocal = LOCAL_HOSTS.has(host.toLowerCase());
    console.log(`Database: ${env.db.name} on ${host || '(unset)'} (${isLocal ? 'LOCAL' : 'REMOTE'})`);
    if (!isLocal && !allowRemote) throw new Error('This is not a local database. Nothing was changed. Add --allow-remote if you really mean to write there.');

    // Brings the schema up to date (additive) so the role is accepted even if the server has not restarted yet.
    await initSchema();

    const existing = (await pool.query("SELECT count(*)::int AS n FROM users WHERE role = $1 AND status = 'active' AND deleted_at IS NULL", [SUPER_ADMIN_ROLE])).rows[0].n;
    if (existing > 0 && !allowAdditional) throw new Error(`${existing} active Super Admin account(s) already exist. Nothing was created. Use --allow-additional to add another.`);

    const name = await ask('Full name: ');
    const email = (await ask('Email address: ')).toLowerCase();
    if (!name || name.length > 120) throw new Error('Enter a name of at most 120 characters.');
    if (!isEmail(email)) throw new Error('Enter a valid email address.');
    if ((await pool.query('SELECT 1 FROM users WHERE lower(email) = $1', [email])).rowCount) {
        throw new Error('A user with this email already exists. Nothing was changed.');
    }

    const password = await askHidden('Password (hidden): ');
    const again = await askHidden('Repeat password: ');
    if (password !== again) throw new Error('The passwords do not match. Nothing was changed.');
    const problem = passwordProblem(password, { email, name });
    if (problem) throw new Error(`${problem}. Nothing was changed.`);

    const passwordHash = await hashPassword(password);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { rows } = await client.query(
            `INSERT INTO users (name, email, password_hash, role, status, must_change_password, password_changed_at)
             VALUES ($1, $2, $3, $4, 'active', FALSE, clock_timestamp()) RETURNING id`,
            [name, email, passwordHash, SUPER_ADMIN_ROLE]
        );
        await authModel.recordAudit(client, { event: 'user_created', actorId: null, targetId: rows[0].id, detail: { role: SUPER_ADMIN_ROLE, status: 'active' } });
        await client.query('COMMIT');
        console.log(`\nSuper Admin ${email} created. Sign in on the normal login page.`);
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error.code === '23505' ? new Error('A user with this email already exists. Nothing was changed.') : error;
    } finally {
        client.release();
    }
} catch (error) {
    console.error(`\n${error.message}`);
    process.exitCode = 1;
} finally {
    await pool.end();
}
