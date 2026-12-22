import express from 'express';
import * as c from '../controllers/labourController.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

// Mounted at /api/projects/:id/labour (staff-only guard applied by projectRoutes).
const router = express.Router({ mergeParams: true });
router.param('labourId', validateIdParam);

router.route('/').get(c.list).post(c.create);
router.route('/attendance').get(c.attendance).put(c.markAttendance);
router.get('/cost-report', c.costReport);
router.post('/bulk-payments', c.bulkPayments);
router.route('/:labourId').patch(c.update);
router.route('/:labourId/payments').get(c.listPayments).post(c.recordPayment);

export default router;
