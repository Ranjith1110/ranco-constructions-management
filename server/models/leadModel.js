import { worksOnBusinessData } from '../utils/companyScope.js';
import { env } from '../config/env.js';
import { ACTIVE_STAGES } from '../utils/leadConstants.js';

// The timezone comes from validated configuration (letters, digits, _ + - /), and single quotes are doubled anyway.
const TZ = `'${env.businessTimeZone.replace(/'/g, "''")}'`;

const FOLLOW_UP_STATUS = `
    CASE
        WHEN l.next_follow_up_at IS NULL THEN 'none'
        WHEN l.stage IN ('won', 'lost') THEN 'inactive'
        WHEN l.next_follow_up_at < now() THEN 'overdue'
        WHEN (l.next_follow_up_at AT TIME ZONE ${TZ})::date = (now() AT TIME ZONE ${TZ})::date THEN 'due_today'
        ELSE 'upcoming'
    END`;

const LEAD_SELECT = `
    SELECT l.id, l.name, l.company, l.phone, l.email, l.location, l.project_type,
           l.budget::float8 AS budget, l.source, l.priority, l.stage,
           l.owner_id, o.name AS owner_name, (o.deleted_at IS NOT NULL) AS owner_deleted, l.requirement,
           l.next_follow_up_at, ${FOLLOW_UP_STATUS} AS follow_up_status,
           l.last_contacted_at, l.converted_client_id, c.name AS converted_client_name, (c.deleted_at IS NOT NULL) AS converted_client_deleted, l.converted_at,
           l.lost_reason, l.lost_at, l.created_by, cb.name AS created_by_name, l.updated_by,
           l.created_at, l.updated_at, l.version
    FROM leads l
    LEFT JOIN users o ON o.id = l.owner_id
    LEFT JOIN users cb ON cb.id = l.created_by
    LEFT JOIN clients c ON c.id = l.converted_client_id`;

export const escapeLike = (value) => value.replace(/[\\%_]/g, '\\$&');

export async function getLead(db, id) {
    const { rows } = await db.query(`${LEAD_SELECT} WHERE l.id = $1 AND l.deleted_at IS NULL`, [id]);
    return rows[0] ?? null;
}

/** Locks the lead row for the rest of the transaction; the returned row is the authoritative current state. */
export async function lockLead(db, id) {
    const { rows } = await db.query('SELECT * FROM leads WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
    return rows[0] ?? null;
}

const SORT_COLUMNS = {
    created_at: 'l.created_at',
    updated_at: 'l.updated_at',
    name: 'lower(l.name)',
    budget: 'l.budget',
    stage: 'l.stage',
    priority: `CASE l.priority WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 WHEN 'Low' THEN 3 ELSE 4 END`,
    next_follow_up_at: 'l.next_follow_up_at',
};
export const SORT_KEYS = Object.keys(SORT_COLUMNS);

/** Builds a parameterised WHERE clause from validated filters. No request text is ever concatenated into SQL. */
function buildWhere(filters) {
    const params = [];
    const add = (value) => {
        params.push(value);
        return `$${params.length}`;
    };
    const conditions = ['l.deleted_at IS NULL'];

    if (filters.search) {
        const like = add(`%${escapeLike(filters.search)}%`);
        const parts = [`l.name ILIKE ${like}`, `l.company ILIKE ${like}`, `l.location ILIKE ${like}`, `l.email ILIKE ${like}`, `l.project_type ILIKE ${like}`, `l.phone ILIKE ${like}`];
        const digits = filters.search.replace(/\D/g, '');
        if (digits.length >= 3) parts.push(`regexp_replace(l.phone, '\\D', '', 'g') LIKE ${add(`%${digits}%`)}`);
        if (/^#?\d{1,9}$/.test(filters.search)) parts.push(`l.id = ${add(Number(filters.search.replace('#', '')))}`);
        conditions.push(`(${parts.join(' OR ')})`);
    }
    if (filters.source) conditions.push(`l.source = ${add(filters.source)}`);
    if (filters.priority) conditions.push(`l.priority = ${add(filters.priority)}`);
    if (filters.projectType) conditions.push(`lower(l.project_type) = ${add(filters.projectType.toLowerCase())}`);
    if (filters.stages?.length) conditions.push(`l.stage = ANY(${add(filters.stages)})`);
    if (filters.owner === 'unassigned') conditions.push('l.owner_id IS NULL');
    else if (filters.owner) conditions.push(`l.owner_id = ${add(filters.owner)}`);
    if (filters.followUp) conditions.push(`(${FOLLOW_UP_STATUS}) = ${add(filters.followUp)}`);

    return { where: conditions.join(' AND '), params };
}

export async function listLeads(db, filters, { page, limit, sort, order }) {
    const { where, params } = buildWhere(filters);
    const direction = order === 'asc' ? 'ASC' : 'DESC';
    const nulls = sort === 'next_follow_up_at' ? 'NULLS LAST' : '';
    const offset = (page - 1) * limit;

    const [rows, totals] = await Promise.all([
        db.query(
            `${LEAD_SELECT} WHERE ${where} ORDER BY ${SORT_COLUMNS[sort]} ${direction} ${nulls}, l.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
            [...params, limit, offset]
        ),
        db.query(
            `SELECT l.stage, COUNT(*)::int AS count, COALESCE(SUM(l.budget), 0)::float8 AS budget FROM leads l WHERE ${where} GROUP BY l.stage`,
            params
        ),
    ]);

    const stageTotals = {};
    let total = 0;
    for (const row of totals.rows) {
        stageTotals[row.stage] = { count: row.count, budget: row.budget };
        total += row.count;
    }
    return { leads: rows.rows, total, stageTotals };
}

/** Per-stage lead counts for the same search/filters as a list, ignoring the stage filter itself (so every stage tab keeps its count). */
export async function stageCounts(db, filters) {
    const { where, params } = buildWhere({ ...filters, stages: undefined });
    const { rows } = await db.query(`SELECT l.stage, COUNT(*)::int AS count FROM leads l WHERE ${where} GROUP BY l.stage`, params);
    return Object.fromEntries(rows.map((r) => [r.stage, r.count]));
}

/** KPI counts over every non-deleted lead (not the filtered list). Business-timezone calendar boundaries. */
export async function getStatistics(db) {
    const { rows } = await db.query(
        `SELECT
            COUNT(*) FILTER (WHERE stage = ANY($1))::int AS open_count,
            COALESCE(SUM(budget) FILTER (WHERE stage = ANY($1)), 0)::float8 AS open_value,
            COUNT(*) FILTER (WHERE stage = ANY($1) AND next_follow_up_at >= now()
                AND (next_follow_up_at AT TIME ZONE ${TZ})::date = (now() AT TIME ZONE ${TZ})::date)::int AS due_today,
            COUNT(*) FILTER (WHERE stage = ANY($1) AND next_follow_up_at < now())::int AS overdue,
            COUNT(*) FILTER (WHERE date_trunc('month', created_at AT TIME ZONE ${TZ}) = date_trunc('month', now() AT TIME ZONE ${TZ}))::int AS new_this_month,
            COUNT(*) FILTER (WHERE stage = 'won')::int AS won_count,
            COALESCE(SUM(budget) FILTER (WHERE stage = 'won'), 0)::float8 AS won_value,
            COUNT(*) FILTER (WHERE stage = 'lost')::int AS lost_count
         FROM leads WHERE deleted_at IS NULL`,
        [ACTIVE_STAGES]
    );
    const row = rows[0];
    const closed = row.won_count + row.lost_count;
    return {
        open_count: row.open_count,
        open_value: row.open_value,
        due_today: row.due_today,
        overdue: row.overdue,
        new_this_month: row.new_this_month,
        won_count: row.won_count,
        won_value: row.won_value,
        lost_count: row.lost_count,
        // null (not NaN / Infinity) when nothing has been closed yet.
        win_rate: closed === 0 ? null : Math.round((row.won_count / closed) * 1000) / 10,
    };
}

/** Id of a Web Enquiry lead with the same contact and message created in the last 10 minutes, or null. */
export async function findRecentWebEnquiry(db, { phone, email, name, requirement }) {
    const digits = phone ? phone.replace(/\D/g, '') : '';
    const { rows } = await db.query(
        `SELECT id FROM leads
         WHERE deleted_at IS NULL AND source = 'Web Enquiry' AND created_at > clock_timestamp() - interval '10 minutes'
           AND lower(name) = lower($1) AND COALESCE(requirement, '') = COALESCE($2, '')
           AND (($3 <> '' AND regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = $3) OR ($4 <> '' AND lower(COALESCE(email, '')) = $4))
         ORDER BY id DESC LIMIT 1`,
        [name, requirement, digits, email ? email.toLowerCase() : '']
    );
    return rows[0]?.id ?? null;
}

export async function findPossibleDuplicates(db, { phone, email, excludeId }) {
    const digits = phone ? phone.replace(/\D/g, '') : '';
    const conditions = [];
    const params = [excludeId];
    if (digits.length >= 7) {
        params.push(digits);
        conditions.push(`regexp_replace(phone, '\\D', '', 'g') = $${params.length}`);
    }
    if (email) {
        params.push(email.toLowerCase());
        conditions.push(`lower(email) = $${params.length}`);
    }
    if (!conditions.length) return [];
    const { rows } = await db.query(
        `SELECT id, name, stage FROM leads WHERE deleted_at IS NULL AND id <> $1 AND (${conditions.join(' OR ')}) ORDER BY id DESC LIMIT 5`,
        params
    );
    return rows;
}

// Minimum data needed by the owner dropdowns: id, name and whether the account is still active. Only active internal
// users can be newly assigned; an inactive user is listed only while they still own a lead, so existing assignments
// stay visible and filterable.
export async function listOwners(db, roles) {
    const { rows } = await db.query(
        `SELECT u.id, u.name, (u.status = 'active' AND u.deleted_at IS NULL) AS active, (u.deleted_at IS NOT NULL) AS deleted FROM users u
          WHERE (u.status = 'active' AND u.deleted_at IS NULL AND u.role = ANY($1) AND ${worksOnBusinessData('u')})
             OR u.id IN (SELECT owner_id FROM leads WHERE owner_id IS NOT NULL AND deleted_at IS NULL)
          ORDER BY lower(u.name), u.id`,
        [roles]
    );
    return rows;
}
