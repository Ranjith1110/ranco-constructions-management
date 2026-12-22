import express from 'express';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';
import * as c from '../controllers/expenseCategoryController.js';

// Mounted at /api/finance BEFORE the legacy /:projectId router; only handles /expense-categories.
const router = express.Router();
router.param('categoryId', validateIdParam);
router.use('/expense-categories', protect, authorizeRoles(...INTERNAL_ROLES));
router.route('/expense-categories').get(c.list).post(c.create);
router.patch('/expense-categories/:categoryId', c.update);
export default router;
