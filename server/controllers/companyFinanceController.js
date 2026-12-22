import { handler, ip, num, pickQuery, sendBuffer } from '../utils/controllerHelpers.js';
import * as company from '../services/companyFinanceService.js';
import * as gst from '../services/gstReportService.js';
import * as recon from '../services/financeReconciliationService.js';
import * as payroll from '../services/payrollService.js';

const key = (req) => req.get('Idempotency-Key');
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const bsQuery = (req) => pickQuery(req.query, ['range', 'from', 'to', 'project_id', 'search', 'direction', 'category', 'page', 'limit']);
const gstQuery = (req) => pickQuery(req.query, ['from', 'to', 'project_id', 'type', 'taxability', 'rate', 'search', 'page', 'limit']);

export const projectOptions = handler(async (req, res) => res.json(await company.projectOptions(req.user)));
export const overview = handler(async (req, res) => res.json(await company.overview(req.user, pickQuery(req.query, ['range', 'from', 'to', 'project_id', 'granularity', 'periods', 'payroll_month']))));
export const trends = handler(async (req, res) => res.json(await company.trends(req.user, pickQuery(req.query, ['granularity', 'periods', 'project_id']))));
export const overdue = handler(async (req, res) => res.json(await company.overdueInvoices(req.user, pickQuery(req.query, ['project_id']))));
export const balanceSheet = handler(async (req, res) => res.json(await company.balanceSheet(req.user, bsQuery(req))));
export const balanceSheetXlsx = handler(async (req, res) => sendBuffer(res, await company.exportExcel(req.user, bsQuery(req), ip(req)), XLSX, 'company-balance-sheet.xlsx'));
export const balanceSheetPdf = handler(async (req, res) => sendBuffer(res, await company.exportPdf(req.user, bsQuery(req), ip(req)), 'application/pdf', 'company-balance-sheet.pdf'));
export const gstReport = handler(async (req, res) => res.json(await gst.report(req.user, gstQuery(req))));
export const gstXlsx = handler(async (req, res) => sendBuffer(res, await gst.exportExcel(req.user, gstQuery(req), ip(req)), XLSX, 'gst-report.xlsx'));
export const gstPdf = handler(async (req, res) => sendBuffer(res, await gst.exportPdf(req.user, gstQuery(req), ip(req)), 'application/pdf', 'gst-report.pdf'));
export const reconciliation = handler(async (req, res) => res.json(await recon.reconcile(req.user)));

export const payrollPrereq = handler(async (req, res) => res.json(await payroll.prerequisites(req.user)));
export const payrollStaff = handler(async (req, res) => res.json(await payroll.listStaff(req.user)));
export const setSalary = handler(async (req, res) => res.json(await payroll.setSalary(req.user, num(req.params.userId), req.body, ip(req))));
export const listRuns = handler(async (req, res) => res.json(await payroll.listRuns(req.user, pickQuery(req.query, ['month']))));
export const createRun = handler(async (req, res) => { const r = await payroll.createRun(req.user, req.body, key(req), ip(req)); res.status(r.created ? 201 : 200).json(r); });
export const getRun = handler(async (req, res) => res.json(await payroll.getRun(req.user, num(req.params.id))));
export const calculateRun = handler(async (req, res) => res.json(await payroll.calculateRun(req.user, num(req.params.id), ip(req))));
export const reviewRun = handler(async (req, res) => res.json(await payroll.reviewRun(req.user, num(req.params.id), ip(req))));
export const processRun = handler(async (req, res) => res.json(await payroll.processRun(req.user, num(req.params.id), ip(req))));
export const cancelRun = handler(async (req, res) => res.json(await payroll.cancelRun(req.user, num(req.params.id), req.body, ip(req))));
export const updateLine = handler(async (req, res) => res.json(await payroll.updateLine(req.user, num(req.params.id), req.body, ip(req))));
export const payLine = handler(async (req, res) => { const r = await payroll.payLine(req.user, num(req.params.id), req.body, key(req), ip(req)); res.status(r.created ? 201 : 200).json(r); });
export const listAdvances = handler(async (req, res) => res.json(await payroll.listAdvances(req.user, pickQuery(req.query, ['user_id']))));
export const createAdvance = handler(async (req, res) => { const r = await payroll.createAdvance(req.user, req.body, key(req), ip(req)); res.status(r.created ? 201 : 200).json(r); });
