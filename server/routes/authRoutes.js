import express from 'express';
import { changePassword, getMe, login, logout } from '../controllers/authController.js';
import { optionalAuth, protectAllowPasswordChange } from '../middleware/authMiddleware.js';
import { authRateLimiter } from '../middleware/rateLimiter.js';

const router = express.Router();

// Accounts are created by an administrator (POST /api/users); there is no public registration.
router.post('/login', authRateLimiter, login);
router.get('/me', protectAllowPasswordChange, getMe);
// Logout works (and clears the cookie) even when the session has already expired.
router.post('/logout', optionalAuth, logout);
router.post('/change-password', authRateLimiter, protectAllowPasswordChange, changePassword);

export default router;
