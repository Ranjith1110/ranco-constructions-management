import express from 'express';
import * as c from '../controllers/companyFinanceController.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

// Payroll is admin-only; the services enforce it (no payroll policy has been approved for any other role).
const router = express.Router();
router.use(protect, authorizeRoles(...INTERNAL_ROLES));
router.param('id', validateIdParam);
router.param('userId', validateIdParam);
router.get('/prerequisites', c.payrollPrereq);
router.get('/staff', c.payrollStaff);
router.put('/staff/:userId/salary', c.setSalary);
router.route('/runs').get(c.listRuns).post(c.createRun);
router.get('/runs/:id', c.getRun);
router.post('/runs/:id/calculate', c.calculateRun);
router.post('/runs/:id/review', c.reviewRun);
router.post('/runs/:id/process', c.processRun);
router.post('/runs/:id/cancel', c.cancelRun);
router.patch('/lines/:id', c.updateLine);
router.post('/lines/:id/pay', c.payLine);
router.route('/advances').get(c.listAdvances).post(c.createAdvance);
export default router;
