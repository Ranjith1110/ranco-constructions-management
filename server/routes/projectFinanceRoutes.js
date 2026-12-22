import express from 'express';
import * as c from '../controllers/projectFinanceController.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

// Mounted at /api/projects/:id/finance (staff-only guard applied by projectRoutes). Role checks and project access live in the services.
const router = express.Router({ mergeParams: true });
router.param('ledgerId', validateIdParam);
router.get('/', c.getOverview);
router.get('/statistics', c.getOverview);
router.get('/transactions', c.getTransactions);
router.get('/income', c.getIncomeOptions);
router.post('/income', c.postIncome);
router.get('/expense-options', c.getExpenseOptions);
router.route('/expenses').get(c.getExpenses).post(c.postExpense);
router.post('/expenses/:ledgerId/reverse', c.reverseExpense);
router.route('/invoices').get(c.listInvoices).post(c.createInvoice);
export default router;
