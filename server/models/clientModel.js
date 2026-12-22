// Client Management queries. Every statement is parameterised; sort columns come from a whitelist.

export const SORT_COLUMNS = Object.freeze({
    name: 'lower(c.name)',
    created_at: 'c.created_at',
    projects: 'project_count',
});

const CLIENT_SELECT = `
    SELECT c.id, c.name, c.company, c.email, c.phone, c.alternate_phone, c.address, c.city, c.state, c.postal_code,
           c.client_type, c.notes, c.status, c.origin, c.source_lead_id, c.created_by, c.updated_by, c.created_at, c.updated_at, c.version,
           u.name AS created_by_name,
           (SELECT COUNT(*)::int FROM projects p WHERE p.client_id = c.id AND p.deleted_at IS NULL) AS project_count,
           l.id AS lead_id, l.name AS lead_name, l.source AS lead_source, l.converted_at AS lead_converted_at
    FROM clients c
    LEFT JOIN users u ON u.id = c.created_by
    LEFT JOIN leads l ON l.id = COALESCE(c.source_lead_id, (SELECT x.id FROM leads x WHERE x.converted_client_id = c.id ORDER BY x.id LIMIT 1)) AND l.deleted_at IS NULL`;

function listWhere({ search, status, origin }) {
    const params = [];
    const conditions = ['c.deleted_at IS NULL'];
    if (search) {
        params.push(`%${search.replace(/[\\%_]/g, '\\$&')}%`);
        const i = params.length;
        conditions.push(`(c.name ILIKE $${i} OR c.company ILIKE $${i} OR c.email ILIKE $${i} OR c.phone ILIKE $${i} OR c.city ILIKE $${i} OR c.address ILIKE $${i})`);
    }
    if (status) { params.push(status); conditions.push(`c.status = $${params.length}`); }
    if (origin === 'unknown') conditions.push('c.origin IS NULL');
    else if (origin) { params.push(origin); conditions.push(`c.origin = $${params.length}`); }
    return { where: `WHERE ${conditions.join(' AND ')}`, params };
}

export async function listClients(db, filters, { page, limit, sort, order }) {
    const { where, params } = listWhere(filters);
    const total = (await db.query(`SELECT COUNT(*)::int AS n FROM clients c ${where}`, params)).rows[0].n;
    const column = SORT_COLUMNS[sort] ?? SORT_COLUMNS.created_at;
    const direction = order === 'asc' ? 'ASC' : 'DESC';
    const { rows } = await db.query(
        `${CLIENT_SELECT} ${where} ORDER BY ${column} ${direction}, c.id ${direction} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, (page - 1) * limit]
    );
    return { clients: rows, total };
}

export const getClient = async (db, id) => (await db.query(`${CLIENT_SELECT} WHERE c.id = $1 AND c.deleted_at IS NULL`, [id])).rows[0] ?? null;
export const lockClient = async (db, id) => (await db.query('SELECT * FROM clients WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0] ?? null;
/** Like lockClient but also finds a soft-deleted client (restore only). */
export const lockAnyClient = async (db, id) => (await db.query('SELECT * FROM clients WHERE id = $1 FOR UPDATE', [id])).rows[0] ?? null;
/** Shared lock on an ACTIVE client: a delete (FOR UPDATE) and a new project / invoice / receipt for that client can never both pass their checks. */
export const lockActiveClientShared = async (db, id) => (await db.query('SELECT id, name FROM clients WHERE id = $1 AND deleted_at IS NULL FOR SHARE', [id])).rows[0] ?? null;

/**
 * Billing figures per client, from real records only (never from the project budget):
 *   original_contract   sum of the budgets of the client's non-deleted projects (what was originally agreed)
 *   approved_variations sum of APPROVED change orders only (pending / rejected never count)
 *   revised_contract    original + approved variations
 *   invoiced            gross of ISSUED invoices (drafts and cancelled invoices are excluded)
 *   invoice_received    receipt money allocated to those issued invoices (each allocation counted once)
 *   outstanding         invoiced - invoice_received
 *   total_received      every receipt the client paid (invoice-allocated, advances and variation receipts), each counted once
 */
export async function billingForClients(db, clientIds) {
    if (!clientIds.length) return new Map();
    const { rows } = await db.query(
        `SELECT c.id,
                COALESCE((SELECT SUM(p.budget) FROM projects p WHERE p.client_id = c.id AND p.deleted_at IS NULL), 0)::float8 AS original_contract,
                COALESCE((SELECT SUM(co.approved_amount) FROM change_orders co JOIN projects p ON p.id = co.project_id
                           WHERE p.client_id = c.id AND p.deleted_at IS NULL AND co.status = 'approved'), 0)::float8 AS approved_variations,
                COALESCE((SELECT SUM(i.gross_amount) FROM invoices i WHERE i.client_id = c.id AND i.status = 'issued'), 0)::float8 AS invoiced,
                COALESCE((SELECT SUM(a.amount) FROM receipt_allocations a JOIN invoices i ON i.id = a.invoice_id WHERE i.client_id = c.id AND i.status = 'issued'), 0)::float8 AS invoice_received,
                (COALESCE((SELECT SUM(r.amount) FROM client_receipts r WHERE r.client_id = c.id), 0)
                 + COALESCE((SELECT SUM(x.amount) FROM change_order_receipts x JOIN projects p ON p.id = x.project_id WHERE p.client_id = c.id), 0))::float8 AS total_received,
                (SELECT COUNT(*)::int FROM projects p WHERE p.client_id = c.id AND p.deleted_at IS NULL AND p.status NOT IN ('Completed', 'Cancelled')) AS active_project_count
           FROM clients c WHERE c.id = ANY($1::int[])`, [clientIds]);
    const round = (n) => Math.round(n * 100) / 100;
    return new Map(rows.map((r) => [r.id, {
        original_contract: round(r.original_contract),
        approved_variations: round(r.approved_variations),
        revised_contract: round(r.original_contract + r.approved_variations),
        invoiced: round(r.invoiced),
        invoice_received: round(r.invoice_received),
        outstanding: round(r.invoiced - r.invoice_received),
        total_received: round(r.total_received),
        active_project_count: r.active_project_count,
    }]));
}

export async function getStatistics(db) {
    const { rows } = await db.query(`
        SELECT COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE status = 'Active')::int AS active,
               COUNT(*) FILTER (WHERE origin = 'direct')::int AS direct,
               COUNT(*) FILTER (WHERE origin = 'lead_conversion')::int AS lead_converted,
               COUNT(*) FILTER (WHERE origin IS NULL)::int AS unknown_origin
        FROM clients WHERE deleted_at IS NULL`);
    return rows[0];
}

/** Other clients that share a phone number (digits only) or email: shown as a warning, never as a block. */
export async function findPossibleDuplicates(db, { phone, email, excludeId = 0 }) {
    const digits = phone ? phone.replace(/\D/g, '') : '';
    const conditions = [];
    const params = [excludeId];
    if (digits.length >= 7) { params.push(digits); conditions.push(`regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = $${params.length}`); }
    if (email) { params.push(email.toLowerCase()); conditions.push(`lower(COALESCE(email, '')) = $${params.length}`); }
    if (!conditions.length) return [];
    return (await db.query(`SELECT id, name, company FROM clients WHERE id <> $1 AND deleted_at IS NULL AND (${conditions.join(' OR ')}) ORDER BY id DESC LIMIT 5`, params)).rows;
}

/**
 * Unresolved business obligations that block deleting a client. Closed (Completed / Cancelled) projects and fully settled records do not.
 * Run inside the delete transaction AFTER the client row is locked, so nothing can be added for this client while it is counted.
 */
export async function deletionBlockers(db, clientId) {
    const { rows } = await db.query(
        `SELECT
           (SELECT COUNT(*)::int FROM projects p WHERE p.client_id = $1 AND p.deleted_at IS NULL AND p.status NOT IN ('Completed', 'Cancelled')) AS open_projects,
           (SELECT COUNT(*)::int FROM invoices i WHERE i.client_id = $1 AND i.status = 'issued'
               AND i.gross_amount > COALESCE((SELECT SUM(a.amount) FROM receipt_allocations a WHERE a.invoice_id = i.id), 0)) AS unpaid_invoices,
           (SELECT COUNT(*)::int FROM invoices i WHERE i.client_id = $1 AND i.status = 'draft') AS draft_invoices,
           (SELECT COUNT(*)::int FROM client_receipts r WHERE r.client_id = $1
               AND r.amount > COALESCE((SELECT SUM(a.amount) FROM receipt_allocations a WHERE a.receipt_id = r.id), 0)) AS unallocated_receipts`,
        [clientId]);
    return rows[0];
}

export const markDeleted = (db, id, actorId) => db.query(
    'UPDATE clients SET deleted_at = clock_timestamp(), deleted_by = $1, updated_by = $1, updated_at = clock_timestamp(), version = version + 1 WHERE id = $2', [actorId, id]);
export const markRestored = (db, id, actorId) => db.query(
    'UPDATE clients SET deleted_at = NULL, deleted_by = NULL, updated_by = $1, updated_at = clock_timestamp(), version = version + 1 WHERE id = $2', [actorId, id]);
