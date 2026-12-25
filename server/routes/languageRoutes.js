import express from 'express';
import { protect } from '../middleware/authMiddleware.js';
import * as languages from '../services/languageService.js';
import { handler } from '../utils/controllerHelpers.js';

// The signed-in user's own language. There is deliberately no company or user parameter.
const router = express.Router();
router.get('/public', handler(async (req, res) => res.json(await languages.publicSettings())));
router.get('/', protect, handler(async (req, res) => res.json(await languages.forUser(req.user))));
router.put('/preference', protect, handler(async (req, res) => res.json(await languages.setPreference(req.user, req.body))));
export default router;
