import express from 'express';
import * as c from '../controllers/productController.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

// /api/products - the global procurement product catalog (a price list for quotations, not stock).
const router = express.Router();
router.param('productId', validateIdParam);
router.use(protect, authorizeRoles(...INTERNAL_ROLES));
router.route('/').get(c.list).post(c.create);
router.route('/:productId').get(c.one).patch(c.update).delete(c.remove);
export default router;
