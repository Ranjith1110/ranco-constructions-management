// Labour queries. Money columns are NUMERIC; totals are computed in SQL and returned as numbers (two decimals).
const n = (value) => Number(value ?? 0);
const FAR_PAST = '0001-01-01';
const FAR_FUTURE = '9999-12-31';

const ASSIGNMENT_SELECT = `
    SELECT a.id, a.project_id, a.worker_id, a.joining_date::text AS joining_date, a.end_date::text AS end_date, a.wage_type, a.status AS assignment_status, a.version,
           w.name, w.phone, w.status AS worker_status, w.category_id, c.name AS category_name, a.created_at,
           (SELECT r.daily_wage FROM labour_wage_rates r WHERE r.assignment_id = a.id AND r.effective_from <= $2::date ORDER BY r.effective_from DESC LIMIT 1) AS current_wage,
           COALESCE((SELECT SUM(earned) FROM labour_attendance WHERE assignment_id = a.id), 0) AS earned_total,
           COALESCE((SELECT SUM(amount) FROM labour_payments WHERE assignment_id = a.id), 0) AS paid_total
      FROM project_labour_assignments a
      JOIN labour_workers w ON w.id = a.worker_id
      LEFT JOIN labour_categories c ON c.id = w.category_id`;

const balance = (earned, paid) => {
    const net = Math.round((earned - paid) * 100) / 100;
    return { net_balance: net, due: Math.max(net, 0), advance: Math.max(-net, 0) };
};

export const presentAssignment = (row, { showMoney }) => ({
    id: row.id, project_id: row.project_id, worker_id: row.worker_id, name: row.name, phone: row.phone, category_id: row.category_id, category_name: row.category_name,
    joining_date: row.joining_date, end_date: row.end_date, wage_type: row.wage_type, assignment_status: row.assignment_status, worker_status: row.worker_status,
    // "active" means eligible for new attendance and crew work
    status: row.assignment_status === 'active' && row.worker_status === 'active' ? 'active' : row.assignment_status === 'ended' ? 'ended' : 'inactive',
    version: row.version,
    ...(showMoney ? { daily_wage: row.current_wage === null ? null : n(row.current_wage), earned_total: n(row.earned_total), paid_total: n(row.paid_total), ...balance(n(row.earned_total), n(row.paid_total)) } : {}),
});

export async function listAssignments(db, projectId, today, { search, status, escapeLike } = {}) {
    const values = [projectId, today];
    const clauses = ['a.project_id = $1'];
    if (search) { values.push(`%${escapeLike(search)}%`); clauses.push(`(w.name ILIKE $${values.length} OR c.name ILIKE $${values.length} OR w.phone ILIKE $${values.length})`); }
    if (status === 'active') clauses.push("a.status = 'active' AND w.status = 'active'");
    if (status === 'inactive') clauses.push("(a.status = 'ended' OR w.status = 'inactive')");
    const { rows } = await db.query(`${ASSIGNMENT_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY w.name, a.id`, values);
    return rows;
}

export async function getAssignment(db, projectId, id, today, { lock = false } = {}) {
    const { rows } = await db.query(`${ASSIGNMENT_SELECT} WHERE a.project_id = $1 AND a.id = $3${lock ? ' FOR UPDATE OF a' : ''}`, [projectId, today, id]);
    return rows[0] ?? null;
}

export async function listCategories(db, { activeOnly = false } = {}) {
    const { rows } = await db.query(
        `SELECT c.id, c.name, c.default_wage_type, c.active, (SELECT COUNT(*)::int FROM labour_workers w WHERE w.category_id = c.id) AS worker_count
           FROM labour_categories c ${activeOnly ? 'WHERE c.active' : ''} ORDER BY lower(c.name), c.id`);
    return rows;
}

/** Per assignment: period activity, opening and closing cumulative balance, and the current lifetime balance. */
export async function costReport(db, projectId, from, to, today) {
    const lo = from ?? FAR_PAST;
    const hi = to ?? FAR_FUTURE;
    const { rows } = await db.query(
        `SELECT a.id, w.name, c.name AS category_name, a.status AS assignment_status, w.status AS worker_status,
                (SELECT r.daily_wage FROM labour_wage_rates r WHERE r.assignment_id = a.id AND r.effective_from <= $4::date ORDER BY r.effective_from DESC LIMIT 1) AS current_wage,
                (SELECT COUNT(*)::int FROM labour_attendance t WHERE t.assignment_id = a.id AND t.status = 'present' AND t.work_date BETWEEN $2 AND $3) AS full_days,
                (SELECT COUNT(*)::int FROM labour_attendance t WHERE t.assignment_id = a.id AND t.status = 'half' AND t.work_date BETWEEN $2 AND $3) AS half_days,
                (SELECT COUNT(*)::int FROM labour_attendance t WHERE t.assignment_id = a.id AND t.status = 'absent' AND t.work_date BETWEEN $2 AND $3) AS absent_days,
                (SELECT COUNT(*)::int FROM labour_attendance t WHERE t.assignment_id = a.id AND t.status = 'leave' AND t.work_date BETWEEN $2 AND $3) AS leave_days,
                COALESCE((SELECT SUM(earned) FROM labour_attendance t WHERE t.assignment_id = a.id AND t.work_date BETWEEN $2 AND $3), 0) AS earned_period,
                COALESCE((SELECT SUM(amount) FROM labour_payments p WHERE p.assignment_id = a.id AND p.paid_on BETWEEN $2 AND $3), 0) AS paid_period,
                COALESCE((SELECT SUM(earned) FROM labour_attendance t WHERE t.assignment_id = a.id AND t.work_date < $2), 0)
                  - COALESCE((SELECT SUM(amount) FROM labour_payments p WHERE p.assignment_id = a.id AND p.paid_on < $2), 0) AS opening_balance,
                COALESCE((SELECT SUM(earned) FROM labour_attendance t WHERE t.assignment_id = a.id AND t.work_date <= $3), 0)
                  - COALESCE((SELECT SUM(amount) FROM labour_payments p WHERE p.assignment_id = a.id AND p.paid_on <= $3), 0) AS closing_balance,
                COALESCE((SELECT SUM(earned) FROM labour_attendance t WHERE t.assignment_id = a.id), 0) AS earned_total,
                COALESCE((SELECT SUM(amount) FROM labour_payments p WHERE p.assignment_id = a.id), 0) AS paid_total
           FROM project_labour_assignments a JOIN labour_workers w ON w.id = a.worker_id LEFT JOIN labour_categories c ON c.id = w.category_id
          WHERE a.project_id = $1 ORDER BY w.name, a.id`,
        [projectId, lo, hi, today],
    );
    return rows.map((r) => {
        const closing = balance(n(r.closing_balance), 0);
        const current = balance(n(r.earned_total), n(r.paid_total));
        return {
            assignment_id: r.id, name: r.name, category_name: r.category_name, status: r.assignment_status === 'active' && r.worker_status === 'active' ? 'active' : r.assignment_status === 'ended' ? 'ended' : 'inactive',
            daily_wage: r.current_wage === null ? null : n(r.current_wage),
            full_days: r.full_days, half_days: r.half_days, absent_days: r.absent_days, leave_days: r.leave_days,
            payable_days: r.full_days + r.half_days * 0.5,
            earned: n(r.earned_period), paid: n(r.paid_period), opening_balance: n(r.opening_balance),
            closing_balance: n(r.closing_balance), due: closing.due, advance: closing.advance,
            // lifetime figures (as of now): what a payment is validated against
            current_due: current.due, current_advance: current.advance, earned_total: n(r.earned_total), paid_total: n(r.paid_total),
        };
    });
}

export async function balanceOf(db, assignmentId) {
    const { rows } = await db.query(
        `SELECT COALESCE((SELECT SUM(earned) FROM labour_attendance WHERE assignment_id = $1), 0) AS earned,
                COALESCE((SELECT SUM(amount) FROM labour_payments WHERE assignment_id = $1), 0) AS paid`, [assignmentId]);
    const earned = n(rows[0].earned);
    const paid = n(rows[0].paid);
    return { earned, paid, ...balance(earned, paid) };
}

export async function payments(db, assignmentId) {
    const { rows } = await db.query(
        `SELECT p.id, p.voucher_no, p.paid_on::text AS paid_on, p.payment_type, p.amount, p.payment_mode, p.reference, p.notes, p.created_at, u.name AS recorded_by_name
           FROM labour_payments p LEFT JOIN users u ON u.id = p.recorded_by WHERE p.assignment_id = $1 ORDER BY p.paid_on DESC, p.id DESC`, [assignmentId]);
    return rows.map((r) => ({ ...r, amount: n(r.amount) }));
}
