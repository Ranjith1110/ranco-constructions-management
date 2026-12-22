import express from 'express';
import { getProjectProcurement, createProcurementEntry } from '../controllers/procurementController.js';
import * as w from '../controllers/procurementWorkspaceController.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

const router = express.Router();
// Internal staff only; what each role may do inside a project is enforced in services/projectAccess.js (the controllers call loadProject).
const staffOnly = [protect, authorizeRoles(...INTERNAL_ROLES)];

['projectId', 'quotationId', 'poId', 'bidId'].forEach((name) => router.param(name, validateIdParam));

router.route('/:projectId').get(staffOnly, getProjectProcurement).post(staffOnly, createProcurementEntry);
router.get('/:projectId/summary', staffOnly, w.summary);

// Quotations (create/edit/submit/review/cancel/convert: canProcure; approve and reject: admin only)
router.route('/:projectId/quotations').all(staffOnly).get(w.listQuotations).post(w.createQuotation);
router.route('/:projectId/quotations/:quotationId').all(staffOnly).get(w.getQuotation).patch(w.updateQuotation);
for (const action of ['submit', 'review', 'approve', 'reject', 'cancel']) router.post(`/:projectId/quotations/:quotationId/${action}`, staffOnly, w.quotationAction(action));
router.post('/:projectId/quotations/:quotationId/convert', staffOnly, w.convertQuotation);

// Purchase orders and vendor payments
router.get('/:projectId/purchase-orders', staffOnly, w.listOrders);
router.route('/:projectId/purchase-orders/:poId').all(staffOnly).get(w.getOrder).patch(w.updateOrder);
router.post('/:projectId/purchase-orders/:poId/issue', staffOnly, w.issueOrder);
router.post('/:projectId/purchase-orders/:poId/cancel', staffOnly, w.cancelOrder);
router.route('/:projectId/purchase-orders/:poId/payments').all(staffOnly).get(w.listPayments).post(w.recordPayment);
router.get('/:projectId/purchase-orders/:poId/pdf', staffOnly, w.orderPdf);
router.route('/:projectId/purchase-orders/:poId/email').all(staffOnly).get(w.emailPreview).post(w.sendEmail);
router.get('/:projectId/purchase-orders/:poId/whatsapp', staffOnly, w.whatsapp);

// Bid packages and quote comparison (award: admin only)
router.route('/:projectId/bid-packages').all(staffOnly).get(w.listBids).post(w.createBid);
router.route('/:projectId/bid-packages/:bidId').all(staffOnly).get(w.getBid).patch(w.updateBid);
router.post('/:projectId/bid-packages/:bidId/close', staffOnly, w.closeBid);
router.post('/:projectId/bid-packages/:bidId/cancel', staffOnly, w.cancelBid);
router.post('/:projectId/bid-packages/:bidId/award', staffOnly, w.awardBid);

export default router;