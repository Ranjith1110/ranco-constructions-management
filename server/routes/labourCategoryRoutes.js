import express from 'express';
import * as c from '../controllers/labourController.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';

// /api/labour/categories - shared by all projects. Reading is open to internal staff; creating is limited in the service.
const router = express.Router();
router.use(protect, authorizeRoles(...INTERNAL_ROLES));
router.param('categoryId', validateIdParam);
router.route('/categories').get(c.categories).post(c.createCategory);
router.route('/categories/:categoryId').patch(c.updateCategory).delete(c.deleteCategory);

export default router;
