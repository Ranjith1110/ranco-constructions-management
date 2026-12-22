// One-time bootstrap of the first administrator. Run it yourself: `npm run create-admin`.
//   - asks for the details in the terminal; the password is typed hidden, never put on the command line or in logs,
//   - hashes the password and creates an active Admin (no forced password change, since you chose it yourself;
//     it can be changed any time from the profile menu),
//   - refuses to run when a real active administrator already exists (add `--allow-additional` to create another one),
//   - after creating the admin, switches off the old temporary development account `dev@localhost` if it exists.
//     That account is deactivated, never deleted, so the leads and history it owns stay exactly as they are.
// It never runs automatically and never touches existing passwords.
import readline from 'node:readline';
import pool from '../config/db.js';
import { hashPassword, passwordProblem } from '../utils/passwords.js';

const LEGACY_DEV_EMAIL = 'dev@localhost';
const allowAdditional = process.argv.includes('--allow-additional');

const ask = (rl, question) => new Promise((resolve) => rl.question(question, resolve));

// Reads a line without echoing the characters.
function askHidden(question) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        rl._writeToOutput = (text) => { if (text.startsWith(question) || text === '\r\n' || text === '\n') rl.output.write(text); };
        rl.question(question, (answer) => { rl.close(); resolve(answer); });
    });
}

try {
    if (!process.stdin.isTTY) throw new Error('Run this from an interactive terminal so the password can be typed hidden.');

    // The temporary development account does not count: nobody can sign in with it.
    const activeAdmins = (await pool.query("SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND status = 'active' AND deleted_at IS NULL AND lower(email) <> $1", [LEGACY_DEV_EMAIL])).rows[0].n;
    if (activeAdmins > 0 && !allowAdditional) {
        throw new Error(`${activeAdmins} active administrator(s) already exist. Nothing was created. Use --allow-additional to add another one.`);
    }

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const name = (await ask(rl, 'Full name: ')).trim();
    const email = (await ask(rl, 'Email address: ')).trim().toLowerCase();
    rl.close();
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('A name and a valid email address are required.');

    const password = await askHidden('Password (hidden): ');
    const again = await askHidden('Repeat password: ');
    if (password !== again) throw new Error('The passwords do not match.');
    const problem = passwordProblem(password, { email, name });
    if (problem) throw new Error(problem);

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const exists = await client.query('SELECT id FROM users WHERE lower(email) = $1', [email]);
        if (exists.rows.length) throw new Error('A user with this email already exists. Nothing was changed.');
        await client.query(
            `INSERT INTO users (name, email, password_hash, role, status, must_change_password, password_changed_at)
             VALUES ($1, $2, $3, 'admin', 'active', FALSE, clock_timestamp())`,
            [name, email, await hashPassword(password)]
        );
        const retired = await client.query(
            `UPDATE users SET status = 'inactive', updated_at = clock_timestamp(), version = version + 1
              WHERE lower(email) = $1 AND status = 'active' RETURNING id`,
            [LEGACY_DEV_EMAIL]
        );
        await client.query("UPDATE auth_sessions SET revoked_at = clock_timestamp(), revoked_reason = 'account_deactivated' WHERE revoked_at IS NULL AND user_id = ANY($1)", [retired.rows.map((row) => row.id)]);
        await client.query('COMMIT');
        console.log(`\nAdministrator ${email} created. You can sign in now.`);
        if (retired.rowCount) console.log(`The temporary development account ${LEGACY_DEV_EMAIL} was deactivated (its leads and history are untouched).`);
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally {
        client.release();
    }
} catch (error) {
    console.error(`\n${error.message}`);
    process.exitCode = 1;
} finally {
    await pool.end();
}
