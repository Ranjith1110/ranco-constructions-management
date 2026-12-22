import express from 'express';
import * as c from '../controllers/inventoryController.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

// Internal roles only (client and vendor are refused here). Every finer rule (who may receive, approve, adjust, or see costs, and the
// site-engineer project scope) is enforced in the services from the existing project/finance helpers.
const router = express.Router();
router.use(protect, authorizeRoles(...INTERNAL_ROLES));
router.param('id', validateIdParam);

router.get('/units', c.units);
router.route('/categories').get(c.categories).post(c.createCategory);
router.patch('/categories/:id', c.updateCategory);
router.route('/materials').get(c.materials).post(c.createMaterial);
router.route('/materials/:id').get(c.material).patch(c.updateMaterial).delete(c.deleteMaterial);
router.route('/locations').get(c.locations).post(c.createLocation);
router.route('/locations/:id').patch(c.updateLocation).delete(c.deleteLocation);
router.get('/staff-options', c.staffOptions);
router.get('/product-options', c.productOptions);
router.get('/project-options', c.projectOptions);

router.get('/stock', c.stockList);
router.get('/stock/summary', c.stockSummary);
router.get('/movements', c.movements);
router.route('/adjustments').get(c.adjustments).post(c.createAdjustment);

router.get('/purchase-orders', c.orders);
router.get('/purchase-orders/:id', c.orderLines);
router.route('/receipts').get(c.receipts).post(c.createReceipt);
router.get('/receipts/:id', c.receipt);

router.route('/issues').get(c.issueList).post(c.createIssue);
router.get('/issues/:id', c.issue);
router.post('/issues/:id/return', c.returnIssue);

router.route('/transfers').get(c.transferList).post(c.createTransfer);
router.get('/transfers/:id', c.transfer);
for (const a of ['approve', 'reject', 'withdraw', 'dispatch', 'receive', 'decline', 'return']) router.post(`/transfers/:id/${a}`, c.transferAction(a));

router.get('/approvals', c.approvals);
router.post('/approvals/:type/:id/approve', c.decide('approve'));
router.post('/approvals/:type/:id/reject', c.decide('reject'));
router.post('/approvals/:type/:id/withdraw', c.decide('withdraw'));

router.get('/consumption', c.consumption);
router.get('/reconciliation', c.reconciliation);
router.get('/export/:report/:format', c.exportReport);
export default router;
