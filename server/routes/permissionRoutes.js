import express from 'express';
import { protect } from '../middleware/authMiddleware.js';
import { handler, ip } from '../utils/controllerHelpers.js';
import * as permissions from '../services/permissionService.js';

const router = express.Router();
router.use(protect, (req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.get('/me', (req, res) => res.json(permissions.effective(req.user)));
router.get('/catalogue', handler(async (req, res) => res.json(await permissions.catalogue(req.user, req.query))));
router.get('/restrictions', handler(async (req, res) => res.json(await permissions.restrictions(req.user, req.query))));
router.get('/matrix', handler(async (req, res) => res.json(await permissions.matrix(req.user, req.query))));
router.put('/matrix', handler(async (req, res) => res.json(await permissions.saveMatrix(req.user, req.body, ip(req)))));
router.put('/restrictions', handler(async (req, res) => res.json(await permissions.saveRestrictions(req.user, req.body, ip(req)))));
export default router;
