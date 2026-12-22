import { worksOnBusinessData } from '../utils/companyScope.js';
import { startDateSql } from '../utils/attendanceEligibility.js';
import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { HttpError } from '../utils/httpError.js';
import { PAYMENT_MODES } from '../utils/projectConstants.js';
import { withTransaction } from '../utils/transaction.js';
import { paise } from './financeLedger.js';
import * as v from './projectValidation.js';
import { payrollInputs } from './staffAttendanceService.js';

// Company staff payroll. Deliberately separate from construction-labour wages: nothing here reads labour attendance.
//
// Authorization: no payroll policy has been approved by the owner, so EVERYTHING here is admin-only (salary data is the most
// sensitive data in the system). Widening it (for example to accountants) needs an explicit owner decision.
//
// Calculation policy implemented: net = monthly salary - manual deduction - advance recovery. Both deductions are entered
// explicitly by an admin (with a reason) and nothing is inferred from attendance. Staff attendance, leave, weekly-off and
// holiday data do not exist in the system, so attendance-based deductions are NOT calculated and unmarked days are never
// treated as absence. A line stores the inputs it used, and a processed run is frozen.

const bad = (status, message, code) => new HttpError(status, message, code);
export const requireAdmin = (user) => { if (user.role !== 'admin') throw bad(403, 'Payroll and staff salary details are restricted to an administrator'); };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const firstOf = (value) => { if (typeof value !== 'string' || !MONTH.test(value)) throw bad(400, 'Pay month must look like 2026-12'); return `${value}-01`; };
const key = (k) => v.requestKey(k);
const lastDay = (first) => new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 0)).toISOString().slice(0, 10);

const LINE_SQL = `SELECT l.id, l.run_id, l.user_id, u.name, u.designation, u.employee_id, l.base_salary::float8 AS base_salary, l.manual_deduction::float8 AS manual_deduction, l.deduction_reason,
                         l.advance_recovery::float8 AS advance_recovery, l.net_salary::float8 AS net_salary, l.paid_amount::float8 AS paid_amount, (l.net_salary - l.paid_amount)::float8 AS outstanding, l.snapshot
                    FROM payroll_lines l JOIN users u ON u.id = l.user_id`;

async function totals(db, runId) {
    const r = (await db.query(`SELECT COUNT(*)::int AS staff_count, COALESCE(SUM(base_salary), 0) AS base, COALESCE(SUM(manual_deduction), 0) AS ded, COALESCE(SUM(advance_recovery), 0) AS rec,
                                      COALESCE(SUM(net_salary), 0) AS net, COALESCE(SUM(paid_amount), 0) AS paid FROM payroll_lines WHERE run_id = $1`, [runId])).rows[0];
    return { staff_count: r.staff_count, total_base_salary: Number(r.base), total_deductions: (paise(r.ded) + paise(r.rec)) / 100, manual_deductions: Number(r.ded), advance_recoveries: Number(r.rec), total_net_salary: Number(r.net), paid: Number(r.paid), outstanding: (paise(r.net) - paise(r.paid)) / 100 };
}
const RUN_SQL = `SELECT r.id, r.pay_month::text AS pay_month, to_char(r.pay_month, 'YYYY-MM') AS month, r.status, r.notes, r.created_at, r.calculated_at, r.reviewed_at, r.processed_at, r.cancelled_at, r.cancel_reason, cu.name AS created_by_name
                   FROM payroll_runs r LEFT JOIN users cu ON cu.id = r.created_by`;

async function loadRun(db, id, { lock = false } = {}) {
    const row = (await db.query(`${RUN_SQL} WHERE r.id = $1${lock ? ' FOR UPDATE OF r' : ''}`, [id])).rows[0];
    if (!row) throw bad(404, 'Payroll run not found');
    return row;
}

export async function prerequisites(user) {
    requireAdmin(user);
    const [staff, salaries, joined] = await Promise.all([
        pool.query(`SELECT COUNT(*)::int AS n FROM users WHERE deleted_at IS NULL AND status = 'active' AND role = ANY($1) AND ${worksOnBusinessData()}`, [INTERNAL_ROLES]),
        pool.query("SELECT COUNT(*)::int AS n FROM staff_salary_profiles s JOIN users u ON u.id = s.user_id WHERE u.deleted_at IS NULL AND u.status = 'active'"),
        pool.query(`SELECT COUNT(*)::int AS n FROM users WHERE deleted_at IS NULL AND status = 'active' AND role = ANY($1) AND joining_date IS NOT NULL AND ${worksOnBusinessData()}`, [INTERNAL_ROLES]),
    ]);
    const missing = 'Not available';
    const attn = (await pool.query("SELECT (SELECT COUNT(*)::int FROM staff_attendance_sessions) AS sessions, (cardinality((SELECT weekly_off_days FROM staff_attendance_policy WHERE id = 1)) > 0 OR EXISTS (SELECT 1 FROM staff_holidays)) AS configured")).rows[0];
    return {
        items: [
            { key: 'salary', label: 'Staff monthly salary', state: salaries.rows[0].n ? 'partial' : 'missing', detail: `${salaries.rows[0].n} of ${staff.rows[0].n} active staff have a salary on record. Enter salaries under Payroll → Staff salaries.` },
            { key: 'joining', label: 'Staff joining dates', state: joined.rows[0].n === staff.rows[0].n ? 'available' : 'partial', detail: `${joined.rows[0].n} of ${staff.rows[0].n} active staff have a joining date.` },
            { key: 'attendance', label: 'Staff attendance records', state: 'available', detail: `${attn.sessions} check-in record(s) from My Attendance, plus administrator corrections. Monthly present, absent, half-day and unmarked counts are available to payroll as information only.` },
            { key: 'half_day', label: 'Half-day rules', state: 'missing', detail: `${missing}. A half day exists only through an administrator correction; how it affects salary needs an approved company policy.` },
            { key: 'leave', label: 'Leave records and paid/unpaid classification', state: 'available', detail: 'Approved leave carries a Paid or Unpaid classification set by an administrator at approval.' },
            { key: 'weekly_off', label: 'Weekly-off and holiday configuration', state: attn.configured ? 'available' : 'missing', detail: attn.configured ? 'Weekly offs and/or holidays are configured under Staff Attendance.' : `${missing}. An administrator has not set weekly offs or holidays yet.` },
            { key: 'policy', label: 'Salary calculation policy', state: 'missing', detail: 'No approved policy. Payroll therefore supports explicit, reasoned manual deductions only; nothing is deducted automatically.' },
            { key: 'payments', label: 'Salary payment records', state: 'available', detail: 'Supported: payments are recorded per payroll line and appear once in the company ledger.' },
        ],
        blocking: 'Attendance-based deductions stay blocked until the company approves a deduction policy (half-day treatment, unmarked days, unpaid leave). Runs can still be prepared and paid at the contracted salary with explicit adjustments.',
    };
}

// ---- salary profiles -------------------------------------------------------------------------------------------------------

export async function listStaff(user) {
    requireAdmin(user);
    const { rows } = await pool.query(
        `SELECT u.id, u.name, u.role, u.designation, u.employee_id, u.status, u.joining_date::text AS joining_date, s.monthly_salary::float8 AS monthly_salary, s.effective_from::text AS effective_from,
                COALESCE(a.advanced, 0)::float8 - COALESCE(r.recovered, 0)::float8 AS advance_balance
           FROM users u LEFT JOIN staff_salary_profiles s ON s.user_id = u.id
           LEFT JOIN (SELECT user_id, SUM(amount) AS advanced FROM staff_advances GROUP BY 1) a ON a.user_id = u.id
           LEFT JOIN (SELECT user_id, SUM(amount) AS recovered FROM staff_advance_recoveries GROUP BY 1) r ON r.user_id = u.id
          WHERE u.deleted_at IS NULL AND u.role = ANY($1) AND ${worksOnBusinessData('u')} ORDER BY u.status, u.name`, [INTERNAL_ROLES]);
    return { staff: rows };
}

export async function setSalary(actor, userId, body, ip) {
    requireAdmin(actor);
    v.requireBody(body);
    const amount = v.money(body.monthly_salary, 'Monthly salary');
    if (!(amount > 0)) throw bad(400, 'Monthly salary must be greater than zero');
    const effective = v.date(body.effective_from ?? v.today(), 'Effective from');
    const staff = (await pool.query(`SELECT id, role, deleted_at FROM users WHERE id = $1 AND ${worksOnBusinessData()}`, [userId])).rows[0];
    if (!staff || staff.deleted_at || !INTERNAL_ROLES.includes(staff.role)) throw bad(404, 'Staff member not found');
    await withTransaction(async (db) => {
        await db.query(
            `INSERT INTO staff_salary_profiles (user_id, monthly_salary, effective_from, updated_by) VALUES ($1, $2, $3, $4)
             ON CONFLICT (user_id) DO UPDATE SET monthly_salary = $2, effective_from = $3, updated_by = $4, updated_at = clock_timestamp()`, [userId, amount, effective, actor.id]);
        // Salary amounts are confidential; the trail records that a salary changed, never the amount.
        await authModel.recordAudit(db, { event: 'staff_salary_set', actorId: actor.id, targetId: userId, detail: { staff_id: userId }, ip });
    });
    return listStaff(actor);
}

// ---- runs -------------------------------------------------------------------------------------------------------------------

export async function listRuns(user, query = {}) {
    requireAdmin(user);
    const params = [];
    let where = '';
    if (query.month) { params.push(firstOf(query.month)); where = 'WHERE r.pay_month = $1'; }
    const { rows } = await pool.query(`${RUN_SQL} ${where} ORDER BY r.pay_month DESC, r.id DESC LIMIT 60`, params);
    const runs = [];
    for (const r of rows) runs.push({ ...r, ...(await totals(pool, r.id)) });
    return { runs };
}

export async function getRun(user, id) {
    requireAdmin(user);
    const run = await loadRun(pool, id);
    const lines = (await pool.query(`${LINE_SQL} WHERE l.run_id = $1 ORDER BY u.name, l.id`, [id])).rows;
    const payments = (await pool.query(
        `SELECT p.id, p.line_id, u.name, p.amount::float8 AS amount, p.paid_on::text AS paid_on, p.payment_mode, p.reference, p.voucher_no FROM payroll_payments p JOIN users u ON u.id = p.user_id WHERE p.run_id = $1 ORDER BY p.paid_on, p.id`, [id])).rows;
    return { run: { ...run, ...(await totals(pool, id)) }, lines, payments };
}

export async function createRun(actor, body, requestKey, ip) {
    requireAdmin(actor);
    v.requireBody(body);
    const month = firstOf(body.pay_month);
    if (month > `${v.today().slice(0, 7)}-01`) throw bad(400, 'A payroll run cannot be created for a future month');
    const notes = v.text(body.notes, 'Notes', { max: 500 });
    const k = key(requestKey);
    return withTransaction(async (db) => {
        if (k) {
            const dup = (await db.query('SELECT id FROM payroll_runs WHERE created_by = $1 AND client_request_id = $2', [actor.id, k])).rows[0];
            if (dup) return { created: false, run: (await getRun(actor, dup.id)).run };
        }
        let id;
        try {
            id = (await db.query('INSERT INTO payroll_runs (pay_month, notes, created_by, client_request_id) VALUES ($1, $2, $3, $4) RETURNING id', [month, notes, actor.id, k ?? null])).rows[0].id;
        } catch (error) {
            if (error.code === '23505') throw bad(409, 'A payroll run already exists for this month. Cancel it first if it must be redone.', 'RUN_EXISTS');
            throw error;
        }
        await authModel.recordAudit(db, { event: 'payroll_run_created', actorId: actor.id, detail: { run_id: id, month: body.pay_month }, ip });
        return { created: true, run: await loadRun(db, id) };
    });
}

async function advanceBalance(db, userId) {
    const r = (await db.query(`SELECT (SELECT COALESCE(SUM(amount), 0) FROM staff_advances WHERE user_id = $1) - (SELECT COALESCE(SUM(amount), 0) FROM staff_advance_recoveries WHERE user_id = $1) AS balance`, [userId])).rows[0];
    return paise(r.balance);
}

export async function calculateRun(actor, id, ip) {
    requireAdmin(actor);
    return withTransaction(async (db) => {
        const run = await loadRun(db, id, { lock: true });
        if (!['draft', 'calculated', 'reviewed'].includes(run.status)) throw bad(409, `A ${run.status.replace('_', ' ')} run can no longer be recalculated`, 'RUN_LOCKED');
        const end = lastDay(run.pay_month);
        const staff = (await db.query(
            `SELECT u.id, u.name, u.joining_date::text AS joining_date, ${startDateSql('u')}::text AS attendance_start, s.monthly_salary, s.effective_from::text AS effective_from
               FROM users u JOIN staff_salary_profiles s ON s.user_id = u.id
              WHERE u.deleted_at IS NULL AND u.status = 'active' AND u.role = ANY($1) AND ${worksOnBusinessData('u')} AND s.effective_from <= $2 AND ${startDateSql('u')} <= $2`, [INTERNAL_ROLES, end])).rows;
        if (!staff.length) throw bad(409, 'No eligible staff. Enter monthly salaries (Payroll → Staff salaries) for active staff who joined on or before the end of the month, then calculate again.', 'NO_ELIGIBLE_STAFF');
        const keep = staff.map((s) => s.id);
        await db.query('DELETE FROM payroll_lines WHERE run_id = $1 AND NOT (user_id = ANY($2))', [id, keep]);
        const attendanceInputs = await payrollInputs(db, staff.map((x) => x.id), run.month);
        for (const s of staff) {
            const snapshot = {
                monthly_salary: Number(s.monthly_salary), effective_from: s.effective_from, joining_date: s.joining_date, joined_during_month: s.attendance_start > run.pay_month, attendance_start: s.attendance_start,
                policy: 'manual_adjustments_only', attendance_used: false, attendance_inputs: attendanceInputs.get(s.id),
                note: 'Attendance figures are recorded for information. No attendance-based deduction was applied and unmarked days were not treated as absence, because no payroll deduction policy has been approved.',
            };
            await db.query(
                `INSERT INTO payroll_lines (run_id, user_id, base_salary, net_salary, snapshot) VALUES ($1, $2, $3, $3, $4)
                 ON CONFLICT (run_id, user_id) DO UPDATE SET base_salary = $3, snapshot = $4,
                     net_salary = $3 - payroll_lines.manual_deduction - payroll_lines.advance_recovery, updated_at = clock_timestamp()`, [id, s.id, s.monthly_salary, snapshot]);
        }
        const negative = (await db.query('SELECT 1 FROM payroll_lines WHERE run_id = $1 AND net_salary < 0', [id])).rows[0];
        if (negative) throw bad(409, 'A recalculated salary is lower than the deductions already entered. Adjust the deductions first.', 'NEGATIVE_NET');
        await db.query("UPDATE payroll_runs SET status = 'calculated', calculated_at = clock_timestamp(), calculated_by = $2, reviewed_at = NULL, reviewed_by = NULL, updated_at = clock_timestamp() WHERE id = $1", [id, actor.id]);
        await authModel.recordAudit(db, { event: 'payroll_run_calculated', actorId: actor.id, detail: { run_id: id, staff_count: staff.length }, ip });
        return { ...(await getRun(actor, id)) };
    }).then(() => getRun(actor, id));
}

export async function updateLine(actor, lineId, body, ip) {
    requireAdmin(actor);
    v.requireBody(body);
    return withTransaction(async (db) => {
        const line = (await db.query('SELECT l.*, r.status AS run_status FROM payroll_lines l JOIN payroll_runs r ON r.id = l.run_id WHERE l.id = $1 FOR UPDATE OF l', [lineId])).rows[0];
        if (!line) throw bad(404, 'Payroll line not found');
        if (!['calculated', 'reviewed'].includes(line.run_status)) throw bad(409, line.run_status === 'draft' ? 'Calculate the run before adjusting lines' : 'Processed salary lines are frozen and cannot be changed', 'RUN_LOCKED');
        const ded = body.manual_deduction === undefined ? paise(line.manual_deduction) : paise(v.money(body.manual_deduction, 'Deduction'));
        const rec = body.advance_recovery === undefined ? paise(line.advance_recovery) : paise(v.money(body.advance_recovery, 'Advance recovery'));
        const reason = body.deduction_reason === undefined ? line.deduction_reason : v.text(body.deduction_reason, 'Deduction reason', { max: 300 });
        if (ded > 0 && !reason) throw bad(400, 'Give a reason for the deduction');
        if (rec > 0 && rec > await advanceBalance(db, line.user_id)) throw bad(400, 'The advance recovery is more than the outstanding advance balance', 'OVER_RECOVERY');
        const base = paise(line.base_salary);
        if (ded + rec > base) throw bad(400, 'Deductions cannot be more than the salary');
        await db.query("UPDATE payroll_lines SET manual_deduction = $2, deduction_reason = $3, advance_recovery = $4, net_salary = $5, updated_at = clock_timestamp() WHERE id = $1",
            [lineId, ded / 100, ded > 0 ? reason : null, rec / 100, (base - ded - rec) / 100]);
        await db.query("UPDATE payroll_runs SET status = 'calculated', reviewed_at = NULL, reviewed_by = NULL, updated_at = clock_timestamp() WHERE id = $1", [line.run_id]);
        await authModel.recordAudit(db, { event: 'payroll_line_adjusted', actorId: actor.id, detail: { run_id: line.run_id, line_id: lineId, staff_id: line.user_id, reason: ded > 0 ? reason : undefined }, ip });
        return (await db.query(`${LINE_SQL} WHERE l.id = $1`, [lineId])).rows[0];
    });
}

export async function reviewRun(actor, id, ip) {
    requireAdmin(actor);
    await withTransaction(async (db) => {
        const run = await loadRun(db, id, { lock: true });
        if (run.status !== 'calculated') throw bad(409, 'Only a calculated run can be marked reviewed', 'BAD_STATE');
        await db.query("UPDATE payroll_runs SET status = 'reviewed', reviewed_at = clock_timestamp(), reviewed_by = $2, updated_at = clock_timestamp() WHERE id = $1", [id, actor.id]);
        await authModel.recordAudit(db, { event: 'payroll_run_reviewed', actorId: actor.id, detail: { run_id: id }, ip });
    });
    return getRun(actor, id);
}

export async function processRun(actor, id, ip) {
    requireAdmin(actor);
    await withTransaction(async (db) => {
        const run = await loadRun(db, id, { lock: true });
        if (run.status !== 'reviewed') throw bad(409, 'Review the calculated run before processing it', 'BAD_STATE');
        const lines = (await db.query('SELECT id, user_id, advance_recovery FROM payroll_lines WHERE run_id = $1 FOR UPDATE', [id])).rows;
        if (!lines.length) throw bad(409, 'The run has no staff lines', 'NO_LINES');
        for (const l of lines.filter((x) => paise(x.advance_recovery) > 0)) {
            if (paise(l.advance_recovery) > await advanceBalance(db, l.user_id)) throw bad(409, 'An advance recovery now exceeds the staff member\'s outstanding advance balance. Adjust the line.', 'OVER_RECOVERY');
            await db.query('INSERT INTO staff_advance_recoveries (user_id, line_id, amount) VALUES ($1, $2, $3)', [l.user_id, l.id, l.advance_recovery]);
        }
        await db.query("UPDATE payroll_runs SET status = 'processed', processed_at = clock_timestamp(), processed_by = $2, updated_at = clock_timestamp() WHERE id = $1", [id, actor.id]);
        await authModel.recordAudit(db, { event: 'payroll_run_processed', actorId: actor.id, detail: { run_id: id, staff_count: lines.length }, ip });
    });
    return getRun(actor, id);
}

export async function cancelRun(actor, id, body, ip) {
    requireAdmin(actor);
    const reason = v.text(body?.reason, 'Reason', { max: 500, required: true });
    await withTransaction(async (db) => {
        const run = await loadRun(db, id, { lock: true });
        if (run.status === 'cancelled') throw bad(409, 'This run is already cancelled', 'BAD_STATE');
        const paid = (await db.query('SELECT 1 FROM payroll_payments WHERE run_id = $1 LIMIT 1', [id])).rows[0];
        if (paid) throw bad(409, 'Salary payments exist for this run, so it cannot be cancelled. Payment reversal is not available yet.', 'HAS_PAYMENTS');
        const recov = (await db.query('SELECT 1 FROM staff_advance_recoveries r JOIN payroll_lines l ON l.id = r.line_id WHERE l.run_id = $1 LIMIT 1', [id])).rows[0];
        if (recov) throw bad(409, 'This processed run recovered staff advances, and that cannot be undone from here, so it cannot be cancelled.', 'HAS_RECOVERIES');
        await db.query("UPDATE payroll_runs SET status = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = $2, cancel_reason = $3, updated_at = clock_timestamp() WHERE id = $1", [id, actor.id, reason]);
        await authModel.recordAudit(db, { event: 'payroll_run_cancelled', actorId: actor.id, detail: { run_id: id, reason }, ip });
    });
    return getRun(actor, id);
}

export async function payLine(actor, lineId, body, requestKey, ip) {
    requireAdmin(actor);
    v.requireBody(body);
    const amount = v.money(body.amount, 'Amount');
    if (!(amount > 0)) throw bad(400, 'Amount must be greater than zero');
    const paidOn = v.date(body.paid_on ?? v.today(), 'Payment date');
    if (paidOn > v.today()) throw bad(400, 'Payment date cannot be in the future');
    const mode = v.oneOf(body.payment_mode, 'Payment mode', PAYMENT_MODES);
    const reference = v.text(body.reference, 'Reference', { max: 100 });
    const notes = v.text(body.notes, 'Notes', { max: 500 });
    const k = key(requestKey);
    return withTransaction(async (db) => {
        const line = (await db.query('SELECT l.*, r.status AS run_status, r.id AS rid FROM payroll_lines l JOIN payroll_runs r ON r.id = l.run_id WHERE l.id = $1 FOR UPDATE OF l', [lineId])).rows[0];
        if (!line) throw bad(404, 'Payroll line not found');
        if (k) {
            const dup = (await db.query('SELECT id, voucher_no, amount FROM payroll_payments WHERE line_id = $1 AND client_request_id = $2', [lineId, k])).rows[0];
            if (dup) return { created: false, payment_id: dup.id, voucher_no: dup.voucher_no, amount: Number(dup.amount) };
        }
        await db.query('SELECT id FROM payroll_runs WHERE id = $1 FOR UPDATE', [line.rid]);
        if (!['processed', 'partially_paid'].includes(line.run_status)) throw bad(409, 'Salary can be paid only after the run is processed', 'BAD_STATE');
        const remaining = paise(line.net_salary) - paise(line.paid_amount);
        if (paise(amount) > remaining) throw bad(409, `The payment is more than the unpaid salary (${remaining / 100})`, 'OVERPAYMENT');
        const pay = (await db.query(
            `INSERT INTO payroll_payments (line_id, run_id, user_id, amount, paid_on, payment_mode, reference, notes, recorded_by, client_request_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, voucher_no`, [lineId, line.rid, line.user_id, amount, paidOn, mode, reference, notes, actor.id, k ?? null])).rows[0];
        await db.query('UPDATE payroll_lines SET paid_amount = paid_amount + $2, updated_at = clock_timestamp() WHERE id = $1', [lineId, amount]);
        const t = await totals(db, line.rid);
        const status = paise(t.paid) >= paise(t.total_net_salary) ? 'paid' : 'partially_paid';
        await db.query('UPDATE payroll_runs SET status = $2, updated_at = clock_timestamp() WHERE id = $1', [line.rid, status]);
        await authModel.recordAudit(db, { event: 'payroll_salary_paid', actorId: actor.id, detail: { run_id: line.rid, line_id: lineId, payment_id: pay.id, staff_id: line.user_id, voucher_no: pay.voucher_no }, ip });
        return { created: true, payment_id: pay.id, voucher_no: pay.voucher_no, amount, run_status: status };
    });
}

// ---- staff advances -----------------------------------------------------------------------------------------------------------

export async function listAdvances(user, query = {}) {
    requireAdmin(user);
    const params = [];
    let where = '';
    if (query.user_id) { if (!/^\d+$/.test(String(query.user_id))) throw bad(400, 'The staff filter is not valid'); params.push(Number(query.user_id)); where = 'WHERE a.user_id = $1'; }
    const [history, staff] = await Promise.all([
        pool.query(`SELECT a.id, a.user_id, u.name, a.amount::float8 AS amount, a.advance_date::text AS advance_date, a.payment_mode, a.reference, a.notes, a.voucher_no, ru.name AS recorded_by_name
                      FROM staff_advances a JOIN users u ON u.id = a.user_id LEFT JOIN users ru ON ru.id = a.recorded_by ${where} ORDER BY a.advance_date DESC, a.id DESC LIMIT 200`, params),
        listStaff(user),
    ]);
    return {
        advances: history.rows,
        balances: staff.staff.filter((s) => s.advance_balance !== 0).map((s) => ({ user_id: s.id, name: s.name, outstanding: s.advance_balance })),
        note: 'An advance is real money paid to a staff member and appears once in the company ledger. It is recovered from salary only when an administrator enters a recovery on a payroll line.',
    };
}

export async function createAdvance(actor, body, requestKey, ip) {
    requireAdmin(actor);
    v.requireBody(body);
    const userId = v.id(body.user_id, 'Staff member');
    const amount = v.money(body.amount, 'Amount');
    if (!(amount > 0)) throw bad(400, 'Amount must be greater than zero');
    const date = v.date(body.advance_date ?? v.today(), 'Advance date');
    if (date > v.today()) throw bad(400, 'Advance date cannot be in the future');
    const mode = v.oneOf(body.payment_mode, 'Payment mode', PAYMENT_MODES);
    const reference = v.text(body.reference, 'Reference', { max: 100 });
    const notes = v.text(body.notes, 'Notes', { max: 500 });
    const k = key(requestKey);
    return withTransaction(async (db) => {
        const staff = (await db.query(`SELECT id, role, status, deleted_at FROM users WHERE id = $1 AND ${worksOnBusinessData()}`, [userId])).rows[0];
        if (!staff || staff.deleted_at || !INTERNAL_ROLES.includes(staff.role)) throw bad(404, 'Staff member not found');
        if (staff.status !== 'active') throw bad(409, 'Advances can be paid only to active staff', 'INACTIVE_STAFF');
        if (k) {
            const dup = (await db.query('SELECT id, voucher_no, amount FROM staff_advances WHERE recorded_by = $1 AND client_request_id = $2', [actor.id, k])).rows[0];
            if (dup) return { created: false, advance_id: dup.id, voucher_no: dup.voucher_no, amount: Number(dup.amount) };
        }
        const row = (await db.query(
            `INSERT INTO staff_advances (user_id, amount, advance_date, payment_mode, reference, notes, recorded_by, client_request_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, voucher_no`,
            [userId, amount, date, mode, reference, notes, actor.id, k ?? null])).rows[0];
        await authModel.recordAudit(db, { event: 'staff_advance_recorded', actorId: actor.id, targetId: userId, detail: { advance_id: row.id, staff_id: userId, voucher_no: row.voucher_no }, ip });
        return { created: true, advance_id: row.id, voucher_no: row.voucher_no, amount };
    });
}
