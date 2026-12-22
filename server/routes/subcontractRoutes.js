import express from 'express';
import * as c from '../controllers/subcontractController.js';
import { uploadAttachments } from '../middleware/uploadMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

// Mounted at /api/projects/:id/subcontractors by projectRoutes (staff-only guard applied there).
const router = express.Router({ mergeParams: true });
router.param('subId', validateIdParam);

router.route('/').get(c.list).post(uploadAttachments, c.create);
router.route('/:subId').get(c.getOne).patch(c.update);
router.post('/:subId/execute', c.execute);
router.post('/:subId/status', c.setStatus);
router.route('/:subId/payments').get(c.listPayments).post(c.recordPayment);
router.get('/:subId/document', c.document);

export default router;
