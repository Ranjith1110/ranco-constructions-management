import pool from '../config/db.js';

/** Runs `work(client)` in one transaction: COMMIT on success, ROLLBACK on any error; the client is always released. */
export async function withTransaction(work) {
    const client = await pool.connect();
    let discard = false;
    try {
        await client.query('BEGIN');
        const result = await work(client);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        try {
            await client.query('ROLLBACK');
        } catch {
            discard = true; // the connection is in an unknown state: do not return it to the pool
        }
        throw error;
    } finally {
        client.release(discard ? true : undefined);
    }
}
