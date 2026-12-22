import express from 'express';
import * as c from '../controllers/changeOrderController.js';
import { uploadAttachments } from '../middleware/uploadMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

// Mounted at /api/projects/:id/change-orders by projectRoutes (the staff-only guard is applied there).
const router = express.Router({ mergeParams: true });
['coId', 'attachmentId'].forEach((name) => router.param(name, validateIdParam));

router.route('/').get(c.list).post(uploadAttachments, c.create);
router.get('/export/excel', c.exportExcel);
router.get('/export/pdf', c.exportPdf);
router.route('/:coId').get(c.getOne).patch(c.update);
router.post('/:coId/submit', c.submit);
router.post('/:coId/approve', c.approve);
router.post('/:coId/reject', c.reject);
router.post('/:coId/request-revision', c.requestRevision);
router.post('/:coId/revise', c.revise);
router.post('/:coId/payments', c.recordPayment);
router.post('/:coId/attachments', uploadAttachments, c.addAttachments);
router.get('/:coId/attachments/:attachmentId', c.getAttachment);

export default router;
