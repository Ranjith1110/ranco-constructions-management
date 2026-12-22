import express from 'express';
import * as c from '../controllers/assetController.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

// /api/assets - the single asset service (Register, Usage, Maintenance, Cost). Internal staff only; each service call applies its own rules.
const router = express.Router();
['id', 'usageId', 'maintId'].forEach((name) => router.param(name, validateIdParam));
router.use(protect, authorizeRoles(...INTERNAL_ROLES));

router.route('/').get(c.list).post(c.create);
router.route('/usage').get(c.listUsage).post(c.submitUsage);
router.patch('/usage/:usageId', c.updateUsage);
router.post('/usage/:usageId/approve', c.approveUsage);
router.post('/usage/:usageId/reject', c.rejectUsage);
router.route('/maintenance').get(c.listMaintenance).post(c.createMaintenance);
router.patch('/maintenance/:maintId', c.updateMaintenance);
router.get('/costs', c.costs);
router.route('/:id').get(c.getOne).patch(c.update);
router.post('/:id/deploy', c.deploy);
router.post('/:id/return', c.returnAsset);

export default router;
