import express from 'express';
import { protect } from '../middleware/authMiddleware.js';
import * as branding from '../services/brandingService.js';
import { handler } from '../utils/controllerHelpers.js';
import { sendLogo } from '../utils/sendLogo.js';

// The signed-in user's own company branding. There is deliberately no company parameter.
const router = express.Router();
router.get('/', protect, handler(async (req, res) => res.json(await branding.effective(req.user, req.query.since))));
router.get('/logo', protect, handler(async (req, res) => sendLogo(res, await branding.effectiveLogo(req.user))));
export default router;
