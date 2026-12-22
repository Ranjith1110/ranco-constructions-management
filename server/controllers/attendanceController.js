import { handler, ip, num } from '../utils/controllerHelpers.js';
import * as attendance from '../services/staffAttendanceService.js';
import * as leave from '../services/leaveService.js';
import * as monitorSvc from '../services/attendanceMonitorService.js';
import * as visits from '../services/siteVisitService.js';

// Self-service handlers derive the person from the signed-in session only; a user id sent by the browser is never read.
// The Idempotency-Key header (or body.client_request_id) makes a retried submit return the first result.
const withKey = (req) => ({ ...(req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}), ...(req.get('Idempotency-Key') ? { client_request_id: req.get('Idempotency-Key') } : {}) });
const status = (result) => (result.replayed ? 200 : 201);

export const today = handler(async (req, res) => res.json(await attendance.today(req.user)));
export const checkIn = handler(async (req, res) => { const r = await attendance.checkIn(req.user, withKey(req), ip(req), req.get('user-agent')); res.status(status(r)).json(r); });
export const checkOut = handler(async (req, res) => res.json(await attendance.checkOut(req.user, withKey(req), ip(req), req.get('user-agent'))));
export const history = handler(async (req, res) => res.json(await attendance.history(req.user, req.query)));
export const calendar = handler(async (req, res) => res.json(await attendance.calendar(req.user, req.query)));
export const summary = handler(async (req, res) => res.json(await attendance.summary(req.user, req.query)));
export const exportHistory = handler(async (req, res) => {
    const { name, csv } = await attendance.exportHistory(req.user, req.query);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' }).send(csv);
});

export const overview = handler(async (req, res) => res.json(await attendance.overview(req.user, req.query)));
export const staffDay = handler(async (req, res) => res.json(await attendance.staffDay(req.user, num(req.params.userId), req.params.date)));
export const correct = handler(async (req, res) => res.status(201).json(await attendance.correct(req.user, req.body, ip(req))));
export const policy = handler(async (req, res) => res.json(await attendance.getPolicy(req.user)));
export const setWeeklyOffs = handler(async (req, res) => res.json(await attendance.setWeeklyOffs(req.user, req.body, ip(req))));
export const addHoliday = handler(async (req, res) => res.status(201).json(await attendance.addHoliday(req.user, req.body, ip(req))));
export const removeHoliday = handler(async (req, res) => res.json(await attendance.removeHoliday(req.user, num(req.params.id), ip(req))));
export const payrollInputs = handler(async (req, res) => res.json(await attendance.payrollInputsFor(req.user, req.query)));

export const myLeave = handler(async (req, res) => res.json(await leave.mine(req.user, req.query)));
export const applyLeave = handler(async (req, res) => { const r = await leave.create(req.user, withKey(req), ip(req)); res.status(status(r)).json(r); });
export const cancelLeave = handler(async (req, res) => res.json(await leave.cancel(req.user, num(req.params.id), ip(req))));
export const listLeave = handler(async (req, res) => res.json(await leave.list(req.user, req.query)));
export const reviewLeave = handler(async (req, res) => res.json(await leave.review(req.user, num(req.params.id), req.body, ip(req))));

export const myVisits = handler(async (req, res) => res.json(await visits.mine(req.user, req.query)));
export const requestVisit = handler(async (req, res) => { const r = await visits.create(req.user, withKey(req), ip(req)); res.status(status(r)).json(r); });
export const cancelVisit = handler(async (req, res) => res.json(await visits.cancel(req.user, num(req.params.id), ip(req))));
export const listVisits = handler(async (req, res) => res.json(await visits.list(req.user, req.query)));
export const reviewVisit = handler(async (req, res) => res.json(await visits.review(req.user, num(req.params.id), req.body, ip(req))));

// Monitoring (Admin and Project Manager; scope is enforced in the service). Location detail is never cached.
export const monitor = handler(async (req, res) => res.set('Cache-Control', 'private, no-store').json(await monitorSvc.monitor(req.user, req.query)));
export const monitorDetail = handler(async (req, res) => res.set('Cache-Control', 'private, no-store').json(await monitorSvc.monitorDetail(req.user, req.params.userId, req.params.date)));
export const ownDetail = handler(async (req, res) => res.set('Cache-Control', 'private, no-store').json(await monitorSvc.ownDetail(req.user, req.params.date)));
