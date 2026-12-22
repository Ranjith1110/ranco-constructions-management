import express from 'express';
import pool from '../config/db.js';

const router = express.Router();

// Liveness: the process is up and can answer (response shape unchanged).
router.get('/', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Readiness: PostgreSQL answers within the pool's bounded timeouts. Details are never exposed.
router.get('/ready', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({ status: 'ready', database: 'connected', timestamp: new Date().toISOString() });
    } catch (error) {
        console.error('[readiness] database check failed:', error.code ?? '', error.message);
        res.status(503).json({ status: 'unavailable', database: 'unavailable', timestamp: new Date().toISOString() });
    }
});

export default router;
