import express from 'express';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';
import * as c from '../controllers/invoiceController.js';

// /api/invoices/:invoiceId - authentication + staff roles here; per-invoice project access and finance roles in the services.
const router = express.Router();
router.use(protect, authorizeRoles(...INTERNAL_ROLES));
router.param('invoiceId', validateIdParam);
router.route('/:invoiceId').get(c.get).patch(c.update);
router.post('/:invoiceId/issue', c.issue);
router.post('/:invoiceId/payments', c.pay);
router.post('/:invoiceId/allocate-advance', c.allocate);
router.post('/:invoiceId/cancel', c.cancel);
router.get('/:invoiceId/pdf', c.pdf);
router.route('/:invoiceId/email').get(c.emailPreview).post(c.email);
router.get('/:invoiceId/whatsapp', c.whatsapp);
export default router;
