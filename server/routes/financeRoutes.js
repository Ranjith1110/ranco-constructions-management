import express from 'express';
import { getProjectFinance, addFinanceEntry } from '../controllers/financeController.js';
import * as c from '../controllers/companyFinanceController.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

const router = express.Router();
// Internal staff only; what each role may do inside a project is enforced in services/projectAccess.js (the controllers call loadProject).
const staffOnly = [protect, authorizeRoles(...INTERNAL_ROLES)];

router.param('projectId', validateIdParam);

// Company-level reporting (finance viewers only; checked in the services). These fixed paths must stay above '/:projectId'.
router.get('/projects', staffOnly, c.projectOptions);
router.get('/overview', staffOnly, c.overview);
router.get('/trends', staffOnly, c.trends);
router.get('/overdue-invoices', staffOnly, c.overdue);
router.get('/balance-sheet', staffOnly, c.balanceSheet);
router.get('/balance-sheet/export.xlsx', staffOnly, c.balanceSheetXlsx);
router.get('/balance-sheet/export.pdf', staffOnly, c.balanceSheetPdf);
router.get('/transactions', staffOnly, c.balanceSheet);
router.get('/gst-report', staffOnly, c.gstReport);
router.get('/gst-report/export.xlsx', staffOnly, c.gstXlsx);
router.get('/gst-report/export.pdf', staffOnly, c.gstPdf);
router.get('/reconciliation', staffOnly, c.reconciliation);

router.route('/:projectId').get(staffOnly, getProjectFinance).post(staffOnly, addFinanceEntry);

export default router;