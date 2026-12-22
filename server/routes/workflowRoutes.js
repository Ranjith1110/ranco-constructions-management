import express from 'express';
import * as c from '../controllers/workflowController.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';

// Read-only, Super Admin only. This module describes access; it never grants, changes or enforces any.
const router = express.Router();
router.use(protect, authorizeRoles('super_admin'));
router.get('/roles', c.roles);
router.get('/journey/:role', c.journey);
router.get('/matrix', c.matrix);
router.get('/modules', c.modules);
router.get('/summary', c.summary);
export default router;
