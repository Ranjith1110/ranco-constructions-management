import express from 'express';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';
import * as c from '../controllers/attendanceController.js';

// My Attendance (self-service): every route works on the signed-in person only. Role eligibility is re-checked in the service.
const router = express.Router();
router.use(protect, authorizeRoles(...INTERNAL_ROLES));
router.get('/me/today', c.today);
router.get('/me/days/:date', c.ownDetail);
router.get('/me/history', c.history);
router.get('/me/history/export', c.exportHistory);
router.get('/me/calendar', c.calendar);
router.get('/me/summary', c.summary);
router.post('/check-in', c.checkIn);
router.post('/check-out', c.checkOut);

// Administrator: the monthly staff grid, corrections, weekly offs, holidays and the payroll inputs. Same records as My Attendance.
export const staffAttendanceRouter = express.Router();
staffAttendanceRouter.use(protect, authorizeRoles(...INTERNAL_ROLES));
staffAttendanceRouter.get('/overview', c.overview);
staffAttendanceRouter.get('/monitor', c.monitor);
staffAttendanceRouter.get('/monitor/:userId/:date', (req, res, next) => validateIdParam(req, res, next, req.params.userId, 'userId'), c.monitorDetail);
staffAttendanceRouter.get('/payroll-inputs', c.payrollInputs);
staffAttendanceRouter.get('/users/:userId/days/:date', (req, res, next) => validateIdParam(req, res, next, req.params.userId, 'userId'), c.staffDay);
staffAttendanceRouter.post('/corrections', c.correct);
staffAttendanceRouter.get('/policy', c.policy);
staffAttendanceRouter.put('/policy/weekly-offs', c.setWeeklyOffs);
staffAttendanceRouter.post('/holidays', c.addHoliday);
staffAttendanceRouter.delete('/holidays/:id', (req, res, next) => validateIdParam(req, res, next, req.params.id, 'id'), c.removeHoliday);

const idParam = (req, res, next) => validateIdParam(req, res, next, req.params.id, 'id');
export const leaveRouter = express.Router();
leaveRouter.use(protect, authorizeRoles(...INTERNAL_ROLES));
leaveRouter.get('/me', c.myLeave);
leaveRouter.route('/').get(c.listLeave).post(c.applyLeave);
leaveRouter.post('/:id/cancel', idParam, c.cancelLeave);
leaveRouter.post('/:id/review', idParam, c.reviewLeave);

export const siteVisitRouter = express.Router();
siteVisitRouter.use(protect, authorizeRoles(...INTERNAL_ROLES));
siteVisitRouter.get('/me', c.myVisits);
siteVisitRouter.route('/').get(c.listVisits).post(c.requestVisit);
siteVisitRouter.post('/:id/cancel', idParam, c.cancelVisit);
siteVisitRouter.post('/:id/review', idParam, c.reviewVisit);

export default router;
