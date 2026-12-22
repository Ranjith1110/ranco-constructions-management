// Sets a new password for ONE existing, active administrator. Run it yourself from the server folder: `node scripts/resetAdminPassword.js`.
//   - shows which database it is connected to (local or hosted) and refuses a hosted one unless you add `--allow-remote`,
//   - lists the active administrators and asks you to pick one (by number or by typing the email),
//   - the new password is typed hidden twice, checked against the normal password policy, hashed with the same bcrypt
//     helper the application uses, and never printed, logged or put on the command line,
//   - updates only that account's password; id, role, status and every business record stay as they are,
//   - ends every live session of that account, so the old password and old cookies stop working at once,
//   - records a `password_reset` entry in the authentication audit log (no password or hash in it).
// It never creates users, never touches other accounts and never runs automatically.
import readline from 'node:readline';
import { env } from '../config/env.js';
import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import { hashPassword, passwordProblem } from '../utils/passwords.js';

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
    console.log(`Database: ${env.db.name} on ${host || '(unset)'} (${isLocal ? 'LOCAL' : /render\.com/i.test(host) ? 'HOSTED on Render' : 'REMOTE'})`);
    if (!isLocal && !allowRemote) {
        throw new Error('This is not a local database. Nothing was changed. If you really mean to change the password there, run again with --allow-remote.');
    }

    const admins = (await pool.query(
        "SELECT id, name, email, status FROM users WHERE role = 'admin' AND status = 'active' AND deleted_at IS NULL AND lower(email) <> 'dev@localhost' ORDER BY id"
    )).rows;
    if (admins.length === 0) throw new Error('No active administrator found. Nothing was changed. (The Super Admin creates administrator accounts in the Super Admin portal.)');

    console.log('\nActive administrators:');
    admins.forEach((row, index) => console.log(`  ${index + 1}. ${row.name} <${row.email}> (id ${row.id}, ${row.status})`));
    const choice = (await ask('\nNumber or email of the administrator to update: ')).toLowerCase();
    const chosen = /^\d+$/.test(choice) ? admins[Number(choice) - 1] : admins.find((row) => row.email.toLowerCase() === choice);
    if (!chosen) throw new Error('That is not one of the listed administrators. Nothing was changed.');

    const password = await askHidden(`New password for ${chosen.email} (hidden): `);
    const again = await askHidden('Repeat new password: ');
    if (password !== again) throw new Error('The passwords do not match. Nothing was changed.');
    const problem = passwordProblem(password, { email: chosen.email, name: chosen.name });
    if (problem) throw new Error(`${problem}. Nothing was changed.`);
    const confirm = (await ask(`Type the email again to confirm the change: `)).toLowerCase();
    if (confirm !== chosen.email.toLowerCase()) throw new Error('Confirmation did not match. Nothing was changed.');

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const locked = await client.query(
            "SELECT id FROM users WHERE id = $1 AND role = 'admin' AND status = 'active' AND deleted_at IS NULL FOR UPDATE", [chosen.id]
        );
        if (locked.rowCount !== 1) throw new Error('The account changed while you were working. Nothing was changed.');
        await client.query(
            `UPDATE users SET password_hash = $1, must_change_password = FALSE, password_changed_at = clock_timestamp(),
                    updated_at = clock_timestamp(), version = version + 1 WHERE id = $2`,
            [await hashPassword(password), chosen.id]
        );
        const ended = await authModel.revokeUserSessions(client, chosen.id, 'password_reset');
        await authModel.recordAudit(client, { event: 'password_reset', actorId: null, targetId: chosen.id, detail: { via: 'cli_script', sessions_ended: ended } });
        await client.query('COMMIT');
        console.log(`\nPassword updated for ${chosen.email}. ${ended} active session(s) were ended. Sign in with the new password.`);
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
