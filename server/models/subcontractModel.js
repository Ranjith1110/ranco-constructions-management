// Subcontract queries. Totals are computed in SQL from the payment rows, never stored.
const n = (value) => Number(value ?? 0);

const SELECT = `
    SELECT s.id, s.project_id, s.seq, s.ref, s.vendor_id, v.name AS vendor_name, v.trade AS vendor_trade, v.insurance_expiry::text AS vendor_insurance_expiry,
           s.phase_id, ph.name AS phase_name, s.scope, s.contract_value, s.planned_start::text AS planned_start, s.planned_end::text AS planned_end,
           s.status, s.executed_at, eu.name AS executed_by_name, s.insurance_expiry_at_execution::text AS insurance_expiry_at_execution,
           s.document_name, s.document_mime, s.document_size, (s.document_key IS NOT NULL) AS has_document, s.version, s.created_at, cu.name AS created_by_name,
           COALESCE((SELECT SUM(amount) FROM subcontract_payments p WHERE p.subcontract_id = s.id), 0) AS paid_total,
           (SELECT COUNT(*)::int FROM subcontract_payments p WHERE p.subcontract_id = s.id) AS payment_count
      FROM subcontracts s
      JOIN vendors v ON v.id = s.vendor_id
      LEFT JOIN project_phases ph ON ph.id = s.phase_id
      LEFT JOIN users eu ON eu.id = s.executed_by
      LEFT JOIN users cu ON cu.id = s.created_by`;

export const present = (row) => {
    const value = n(row.contract_value);
    const paid = n(row.paid_total);
    const committed = row.status === 'draft' ? 0 : value; // a draft is not a commitment
    const due = Math.max(Math.round((committed - paid) * 100) / 100, 0);
    const { has_document: hasDocument, document_mime: mime, document_size: size, ...rest } = row;
    return {
        ...rest, contract_value: value, paid_total: paid, due, committed_value: committed,
        payment_status: row.status === 'draft' ? 'not_applicable' : paid <= 0 ? 'unpaid' : due <= 0 ? 'paid' : 'partial',
        document: hasDocument ? { name: row.document_name, mime, size } : null,
    };
};

export async function list(db, projectId, { search, status, escapeLike }) {
    const values = [projectId];
    const clauses = ['s.project_id = $1'];
    if (search) { values.push(`%${escapeLike(search)}%`); clauses.push(`(v.name ILIKE $${values.length} OR s.ref ILIKE $${values.length} OR s.scope ILIKE $${values.length})`); }
    if (status) { values.push(status); clauses.push(`s.status = $${values.length}`); }
    const { rows } = await db.query(`${SELECT} WHERE ${clauses.join(' AND ')} ORDER BY s.seq DESC`, values);
    return rows;
}

export async function get(db, projectId, id, { lock = false } = {}) {
    const { rows } = await db.query(`${SELECT} WHERE s.project_id = $1 AND s.id = $2${lock ? ' FOR UPDATE OF s' : ''}`, [projectId, id]);
    return rows[0] ?? null;
}

export async function history(db, id) {
    const { rows } = await db.query(
        `SELECT h.id, h.event, h.detail, h.created_at, u.name AS actor_name FROM subcontract_history h LEFT JOIN users u ON u.id = h.actor_id WHERE h.subcontract_id = $1 ORDER BY h.id DESC`, [id]);
    return rows;
}

export async function payments(db, id) {
    const { rows } = await db.query(
        `SELECT p.id, p.voucher_no, p.paid_on::text AS paid_on, p.payment_type, p.amount, p.payment_mode, p.reference, p.notes, p.created_at, u.name AS recorded_by_name
           FROM subcontract_payments p LEFT JOIN users u ON u.id = p.recorded_by WHERE p.subcontract_id = $1 ORDER BY p.paid_on DESC, p.id DESC`, [id]);
    return rows.map((r) => ({ ...r, amount: n(r.amount) }));
}

/** Project totals: executed commitments, actual payments and the outstanding difference. Drafts are excluded. */
export async function summary(db, projectId) {
    const { rows } = await db.query(
        `SELECT COALESCE(SUM(s.contract_value) FILTER (WHERE s.status <> 'draft'), 0) AS commitments,
                COALESCE((SELECT SUM(p.amount) FROM subcontract_payments p WHERE p.project_id = $1), 0) AS paid,
                COUNT(*) FILTER (WHERE s.status <> 'draft')::int AS executed_count, COUNT(*)::int AS total_count
           FROM subcontracts s WHERE s.project_id = $1`, [projectId]);
    const commitments = n(rows[0].commitments);
    const paid = n(rows[0].paid);
    return { commitments, paid, outstanding: Math.max(Math.round((commitments - paid) * 100) / 100, 0), executed_count: rows[0].executed_count, total_count: rows[0].total_count };
}

export async function listVendors(db, { search, activeOnly, escapeLike }) {
    const values = [];
    const clauses = [];
    if (activeOnly) clauses.push("status = 'active'");
    if (search) { values.push(`%${escapeLike(search)}%`); clauses.push(`(name ILIKE $${values.length} OR trade ILIKE $${values.length})`); }
    const { rows } = await db.query(
        `SELECT id, name, trade, contact_person, phone, email, insurance_provider, insurance_policy_no, insurance_expiry::text AS insurance_expiry, status, version
           FROM vendors ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY name`, values);
    return rows;
}
