// Change Order queries. All SQL is parameterised. Amounts leave as numbers (NUMERIC(14,2) is exact to two decimals).

const num = (value) => (value === null || value === undefined ? null : Number(value));

const SELECT = `
    SELECT co.*, ph.name AS phase_name, cu.name AS created_by_name, au.name AS approved_by_name,
           (SELECT COUNT(*)::int FROM change_order_attachments a WHERE a.change_order_id = co.id) AS attachment_count,
           COALESCE((SELECT SUM(r.amount) FROM change_order_receipts r WHERE r.change_order_id = co.id), 0) AS received_amount
      FROM change_orders co
      LEFT JOIN project_phases ph ON ph.id = co.phase_id
      LEFT JOIN users cu ON cu.id = co.created_by
      LEFT JOIN users au ON au.id = co.approved_by`;

export const present = (row) => row && ({
    id: row.id, project_id: row.project_id, seq: row.seq, ref: row.ref, title: row.title, category: row.category,
    phase_id: row.phase_id, phase_name: row.phase_name, scope_description: row.scope_description, status: row.status,
    current_version: row.current_version, current_amount: num(row.current_amount), current_time_impact: row.current_time_impact,
    approved_version: row.approved_version, approved_amount: num(row.approved_amount), approved_time_impact: row.approved_time_impact,
    approved_by: row.approved_by, approved_by_name: row.approved_by_name, approved_at: row.approved_at, approval_note: row.approval_note,
    rejected_reason: row.rejected_reason, revision_comment: row.revision_comment,
    created_by: row.created_by, created_by_name: row.created_by_name, created_at: row.created_at, updated_at: row.updated_at, version: row.version,
    attachment_count: row.attachment_count, received_amount: num(row.received_amount),
    // the amount that counts for display: approved amount once approved, otherwise the current estimate
    display_amount: row.status === 'approved' ? num(row.approved_amount) : num(row.current_amount),
    remaining_receivable: row.status === 'approved' && num(row.approved_amount) > 0 ? Math.max(0, Math.round((num(row.approved_amount) - num(row.received_amount)) * 100) / 100) : 0,
});

export async function get(db, projectId, id, { lock = false } = {}) {
    const { rows } = await db.query(`${SELECT} WHERE co.project_id = $1 AND co.id = $2${lock ? ' FOR UPDATE OF co' : ''}`, [projectId, id]);
    return present(rows[0]);
}

export async function list(db, projectId, { search, status, phaseId, category }, escapeLike) {
    const values = [projectId];
    const clauses = ['co.project_id = $1'];
    if (search) { values.push(`%${escapeLike(search)}%`); clauses.push(`(co.ref ILIKE $${values.length} OR co.title ILIKE $${values.length})`); }
    if (status) { values.push(status); clauses.push(`co.status = $${values.length}`); }
    if (phaseId) { values.push(phaseId); clauses.push(`co.phase_id = $${values.length}`); }
    if (category) { values.push(category); clauses.push(`co.category = $${values.length}`); }
    const { rows } = await db.query(`${SELECT} WHERE ${clauses.join(' AND ')} ORDER BY co.seq DESC`, values);
    return rows.map(present);
}

/** Project-wide figures (never filtered). Original contract = projects.budget; pending is excluded from the revised value. */
export async function summary(db, projectId) {
    const { rows } = await db.query(
        `SELECT p.budget AS original,
                COALESCE((SELECT SUM(approved_amount) FROM change_orders WHERE project_id = p.id AND status = 'approved'), 0) AS approved,
                COALESCE((SELECT SUM(current_amount) FROM change_orders WHERE project_id = p.id AND status = 'pending_review'), 0) AS pending,
                COALESCE((SELECT SUM(r.amount) FROM change_order_receipts r WHERE r.project_id = p.id), 0) AS received,
                (SELECT COUNT(*)::int FROM change_orders WHERE project_id = p.id) AS total
           FROM projects p WHERE p.id = $1`,
        [projectId],
    );
    const r = rows[0];
    const original = Number(r.original ?? 0);
    const approved = Number(r.approved);
    return {
        original_contract: original,
        approved_variations: approved,
        revised_contract: Math.round((original + approved) * 100) / 100,
        pending_review_amount: Number(r.pending),
        received_against_variations: Number(r.received),
        total_change_orders: r.total,
    };
}

export async function estimates(db, id) {
    const { rows } = await db.query(
        `SELECT e.id, e.version_no, e.amount, e.time_impact_days, e.scope_notes, e.reason, e.created_at, u.name AS created_by_name
           FROM change_order_estimates e LEFT JOIN users u ON u.id = e.created_by WHERE e.change_order_id = $1 ORDER BY e.version_no`,
        [id],
    );
    return rows.map((r) => ({ ...r, amount: num(r.amount) }));
}

export async function activities(db, id) {
    const { rows } = await db.query(
        `SELECT a.id, a.action, a.from_status, a.to_status, a.note, a.created_at, u.name AS actor_name
           FROM change_order_activities a LEFT JOIN users u ON u.id = a.actor_id WHERE a.change_order_id = $1 ORDER BY a.id`,
        [id],
    );
    return rows;
}

export async function attachments(db, id) {
    const { rows } = await db.query(
        `SELECT a.id, a.original_filename AS file_name, a.mime_type, a.file_size AS size, a.created_at, u.name AS uploaded_by_name
           FROM change_order_attachments a LEFT JOIN users u ON u.id = a.uploaded_by WHERE a.change_order_id = $1 ORDER BY a.id`,
        [id],
    );
    return rows;
}

export async function getAttachment(db, projectId, id, attachmentId) {
    const { rows } = await db.query(
        `SELECT a.* FROM change_order_attachments a JOIN change_orders co ON co.id = a.change_order_id
          WHERE co.project_id = $1 AND co.id = $2 AND a.id = $3`,
        [projectId, id, attachmentId],
    );
    return rows[0] ?? null;
}

export async function receipts(db, id) {
    const { rows } = await db.query(
        `SELECT r.id, r.amount, r.paid_on, r.payment_mode, r.reference, r.notes, r.voucher_no, r.created_at, u.name AS recorded_by_name
           FROM change_order_receipts r LEFT JOIN users u ON u.id = r.recorded_by WHERE r.change_order_id = $1 ORDER BY r.paid_on, r.id`,
        [id],
    );
    return rows.map((r) => ({ ...r, amount: num(r.amount) }));
}

/** Per-phase approved variation totals, used by the Phase Timeline indicator. */
export async function variationsByPhase(db, projectId) {
    const { rows } = await db.query(
        `SELECT phase_id, COUNT(*)::int AS count, SUM(approved_amount) AS amount FROM change_orders
          WHERE project_id = $1 AND status = 'approved' AND phase_id IS NOT NULL GROUP BY phase_id`,
        [projectId],
    );
    return Object.fromEntries(rows.map((r) => [r.phase_id, { count: r.count, amount: Number(r.amount) }]));
}
