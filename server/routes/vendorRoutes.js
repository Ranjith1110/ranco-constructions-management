import express from 'express';
import * as c from '../controllers/vendorController.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

// /api/vendors - the minimum persistent vendor master that Subcontractors need (business records, not login accounts).
const router = express.Router();
router.param('vendorId', validateIdParam);
router.use(protect, authorizeRoles(...INTERNAL_ROLES));
router.route('/').get(c.list).post(c.create);
router.get('/:vendorId/overview', c.overview);
router.patch('/:vendorId/status', c.setStatus);
router.route('/:vendorId').patch(c.update).delete(c.remove);

export default router;
