import fs from 'node:fs';
import pg from 'pg';
import { env } from './env.js';

const { Pool } = pg;

const pool = new Pool({
    host: env.db.host,
    port: env.db.port,
    database: env.db.name,
    user: env.db.user,
    password: env.db.password,
    // Certificate verification stays on; use DB_SSL_CA_FILE for a private CA.
    ssl: env.db.ssl ? { rejectUnauthorized: true, ...(env.db.sslCaFile ? { ca: fs.readFileSync(env.db.sslCaFile, 'utf8') } : {}) } : false,
    max: env.db.poolMax,
    idleTimeoutMillis: env.db.idleTimeoutMs,
    connectionTimeoutMillis: env.db.connectionTimeoutMs,
    query_timeout: env.db.queryTimeoutMs,
    statement_timeout: env.db.queryTimeoutMs,
    application_name: 'vasantha-cms-server',
});

pool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error:', err.code ?? '', err.message);
});

export const connectDB = async () => {
    const client = await pool.connect();
    try {
        await client.query('SELECT NOW()');
        console.log('PostgreSQL connected successfully');
    } finally {
        client.release();
    }
};

let poolClosed = false;
export const closePool = async () => {
    if (poolClosed) return;
    poolClosed = true;
    await pool.end();
};

export default pool;
