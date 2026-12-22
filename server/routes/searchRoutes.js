import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';
import { handler } from '../utils/controllerHelpers.js';
import * as search from '../services/searchService.js';

const router = express.Router();
router.use(protect, authorizeRoles(...INTERNAL_ROLES), (req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
// Per person, generous for type-ahead and tight enough to stop scripted scraping.
router.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: (req) => `u${req.user.id}`, message: { message: 'Too many searches. Wait a moment and try again.' } }));
router.get('/', handler(async (req, res) => res.json(await search.search(req.user, req.query))));
router.get('/history', handler(async (req, res) => res.json(await search.history(req.user))));
router.post('/history', handler(async (req, res) => { await search.remember(req.user, req.body); res.status(204).end(); }));
router.delete('/history', handler(async (req, res) => { await search.clearHistory(req.user); res.status(204).end(); }));
router.delete('/history/:id', (req, res, next) => validateIdParam(req, res, next, req.params.id, 'id'), handler(async (req, res) => { await search.forget(req.user, req.params.id); res.status(204).end(); }));
export default router;
