// Asset queries (one register shared by Assets, Project Equipment and the Balance Sheet). Money columns are NUMERIC -> numbers.
const n = (value) => (value === null || value === undefined ? null : Number(value));

const ASSET_SELECT = `
    SELECT a.*, a.purchase_date::text AS purchase_date_text,
           d.id AS deployment_id, d.project_id AS deployed_project_id, p.name AS deployed_project_name, d.deployed_on::text AS deployed_on, d.expected_return::text AS expected_return,
           (SELECT COUNT(*)::int FROM asset_usage u WHERE u.asset_id = a.id) AS usage_count,
           (SELECT COUNT(*)::int FROM asset_maintenance m WHERE m.asset_id = a.id AND m.status IN ('scheduled', 'in_progress')) AS open_maintenance
      FROM assets a
      LEFT JOIN asset_deployments d ON d.asset_id = a.id AND d.status = 'active'
      LEFT JOIN projects p ON p.id = d.project_id`;

export const presentAsset = (r, { showMoney }) => ({
    id: r.id, asset_code: r.asset_code, name: r.name, category: r.category, equipment_type: r.equipment_type, make: r.make, model: r.model,
    registration_no: r.registration_no, serial_no: r.serial_no, ownership: r.ownership, purchase_date: r.purchase_date_text, current_location: r.current_location,
    hour_meter: n(r.hour_meter), status: r.status, notes: r.notes, version: r.version,
    fuel_included: r.fuel_included, rental_unit: r.rental_unit, included_hours: n(r.included_hours),
    deployment: r.deployment_id ? { id: r.deployment_id, project_id: r.deployed_project_id, project_name: r.deployed_project_name, deployed_on: r.deployed_on, expected_return: r.expected_return } : null,
    usage_count: r.usage_count, open_maintenance: r.open_maintenance,
    ...(showMoney ? { purchase_value: n(r.purchase_value), rental_rate: n(r.rental_rate), overtime_rate: n(r.overtime_rate) } : {}),
});

export async function listAssets(db, { search, status, ownership, escapeLike }) {
    const values = [];
    const clauses = [];
    if (search) { values.push(`%${escapeLike(search)}%`); clauses.push(`(a.name ILIKE $${values.length} OR a.asset_code ILIKE $${values.length} OR a.registration_no ILIKE $${values.length} OR a.serial_no ILIKE $${values.length} OR a.make ILIKE $${values.length})`); }
    if (status) { values.push(status); clauses.push(`a.status = $${values.length}`); }
    if (ownership) { values.push(ownership); clauses.push(`a.ownership = $${values.length}`); }
    const { rows } = await db.query(`${ASSET_SELECT} ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY a.asset_code`, values);
    return rows;
}

export async function getAsset(db, id, { lock = false } = {}) {
    if (lock) {
        const locked = await db.query('SELECT id FROM assets WHERE id = $1 FOR UPDATE', [id]);
        if (!locked.rows[0]) return null;
    }
    const { rows } = await db.query(`${ASSET_SELECT} WHERE a.id = $1`, [id]);
    return rows[0] ?? null;
}

const DEPLOY_SELECT = `
    SELECT d.id, d.asset_id, a.asset_code, a.name AS asset_name, a.hour_meter, a.status AS asset_status, d.project_id, p.name AS project_name, d.deployed_on::text AS deployed_on,
           d.expected_return::text AS expected_return, d.returned_on::text AS returned_on, d.status, d.initial_meter, d.return_meter, d.ownership, d.rental_rate, d.rental_unit,
           d.included_hours, d.overtime_rate, d.fuel_included, d.responsible_user_id, ru.name AS responsible_name
      FROM asset_deployments d JOIN assets a ON a.id = d.asset_id JOIN projects p ON p.id = d.project_id LEFT JOIN users ru ON ru.id = d.responsible_user_id`;

export const presentDeployment = (r, { showMoney }) => ({
    id: r.id, asset_id: r.asset_id, asset_code: r.asset_code, asset_name: r.asset_name, asset_status: r.asset_status, hour_meter: n(r.hour_meter),
    project_id: r.project_id, project_name: r.project_name, deployed_on: r.deployed_on, expected_return: r.expected_return, returned_on: r.returned_on, status: r.status,
    initial_meter: n(r.initial_meter), return_meter: n(r.return_meter), ownership: r.ownership, rental_unit: r.rental_unit, included_hours: n(r.included_hours), fuel_included: r.fuel_included,
    responsible_user_id: r.responsible_user_id, responsible_name: r.responsible_name,
    ...(showMoney ? { rental_rate: n(r.rental_rate), overtime_rate: n(r.overtime_rate) } : {}),
});

export async function deployments(db, { assetId, projectId, status }) {
    const values = [];
    const clauses = [];
    if (assetId) { values.push(assetId); clauses.push(`d.asset_id = $${values.length}`); }
    if (projectId) { values.push(projectId); clauses.push(`d.project_id = $${values.length}`); }
    if (status) { values.push(status); clauses.push(`d.status = $${values.length}`); }
    const { rows } = await db.query(`${DEPLOY_SELECT} ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY d.status, d.deployed_on DESC, d.id DESC`, values);
    return rows;
}

const USAGE_SELECT = `
    SELECT u.*, u.usage_date::text AS usage_day, a.asset_code, a.name AS asset_name, a.ownership, p.name AS project_name, ph.name AS phase_name,
           d.fuel_included, d.rental_unit, sb.name AS submitted_by_name, rb.name AS reviewed_by_name,
           (SELECT m.id FROM asset_maintenance m WHERE m.usage_id = u.id) AS maintenance_id
      FROM asset_usage u JOIN assets a ON a.id = u.asset_id JOIN projects p ON p.id = u.project_id JOIN asset_deployments d ON d.id = u.deployment_id
      LEFT JOIN project_phases ph ON ph.id = u.phase_id LEFT JOIN users sb ON sb.id = u.submitted_by LEFT JOIN users rb ON rb.id = u.reviewed_by`;

export const presentUsage = (r, { showMoney }) => ({
    id: r.id, asset_id: r.asset_id, asset_code: r.asset_code, asset_name: r.asset_name, ownership: r.ownership, project_id: r.project_id, project_name: r.project_name,
    phase_id: r.phase_id, phase_name: r.phase_name, deployment_id: r.deployment_id, usage_date: r.usage_day, operator_name: r.operator_name,
    meter_start: n(r.meter_start), meter_end: n(r.meter_end),
    meter_hours: r.meter_start !== null && r.meter_end !== null ? Math.round((Number(r.meter_end) - Number(r.meter_start)) * 100) / 100 : null,
    hours_worked: n(r.hours_worked), idle_hours: n(r.idle_hours), breakdown_hours: n(r.breakdown_hours), fuel_litres: n(r.fuel_litres), variance_reason: r.variance_reason, remarks: r.remarks,
    status: r.status, rejection_reason: r.rejection_reason, overtime_hours: n(r.overtime_hours), fuel_included: r.fuel_included, maintenance_id: r.maintenance_id,
    submitted_by_name: r.submitted_by_name, reviewed_by_name: r.reviewed_by_name, reviewed_at: r.reviewed_at, version: r.version, posted: r.posting_id !== null,
    ...(showMoney ? { fuel_cost: n(r.fuel_cost), rental_cost: n(r.rental_cost), fuel_charge: n(r.fuel_charge), total_cost: n(r.total_cost) } : {}),
});

export async function listUsage(db, { projectId, assetId, status, from, to, engineerId }) {
    const values = [];
    const clauses = [];
    if (projectId) { values.push(projectId); clauses.push(`u.project_id = $${values.length}`); }
    if (assetId) { values.push(assetId); clauses.push(`u.asset_id = $${values.length}`); }
    if (status) { values.push(status); clauses.push(`u.status = $${values.length}`); }
    if (from) { values.push(from); clauses.push(`u.usage_date >= $${values.length}`); }
    if (to) { values.push(to); clauses.push(`u.usage_date <= $${values.length}`); }
    if (engineerId) { values.push(engineerId); clauses.push(`p.site_engineer_id = $${values.length}`); }
    clauses.push('p.deleted_at IS NULL');
    const { rows } = await db.query(`${USAGE_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY u.usage_date DESC, u.id DESC LIMIT 500`, values);
    return rows;
}

export async function getUsage(db, id, { lock = false } = {}) {
    if (lock) {
        const locked = await db.query('SELECT id FROM asset_usage WHERE id = $1 FOR UPDATE', [id]);
        if (!locked.rows[0]) return null;
    }
    const { rows } = await db.query(`${USAGE_SELECT} WHERE u.id = $1`, [id]);
    return rows[0] ?? null;
}

const MAINT_SELECT = `
    SELECT m.*, m.maintenance_date::text AS maintenance_day, m.completed_on::text AS completed_day, a.asset_code, a.name AS asset_name, p.name AS project_name, cb.name AS created_by_name
      FROM asset_maintenance m JOIN assets a ON a.id = m.asset_id LEFT JOIN projects p ON p.id = m.project_id LEFT JOIN users cb ON cb.id = m.created_by`;

export const presentMaintenance = (r, { showMoney }) => ({
    id: r.id, asset_id: r.asset_id, asset_code: r.asset_code, asset_name: r.asset_name, project_id: r.project_id, project_name: r.project_name, usage_id: r.usage_id,
    maintenance_type: r.maintenance_type, issue: r.issue, maintenance_date: r.maintenance_day, service_provider: r.service_provider, meter_reading: n(r.meter_reading),
    status: r.status, notes: r.notes, completed_on: r.completed_day, created_by_name: r.created_by_name, version: r.version, posted: r.posting_id !== null,
    ...(showMoney ? { estimated_cost: n(r.estimated_cost), actual_cost: n(r.actual_cost) } : {}),
});

export async function listMaintenance(db, { assetId, projectId, status, engineerId }) {
    const values = [];
    const clauses = [];
    if (assetId) { values.push(assetId); clauses.push(`m.asset_id = $${values.length}`); }
    if (projectId) { values.push(projectId); clauses.push(`m.project_id = $${values.length}`); }
    if (status) { values.push(status); clauses.push(`m.status = $${values.length}`); }
    if (engineerId) { values.push(engineerId); clauses.push(`(m.project_id IS NULL OR p.site_engineer_id = $${values.length})`); }
    const { rows } = await db.query(`${MAINT_SELECT} ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY m.maintenance_date DESC, m.id DESC LIMIT 500`, values);
    return rows;
}

export async function getMaintenance(db, id, { lock = false } = {}) {
    if (lock) {
        const locked = await db.query('SELECT id FROM asset_maintenance WHERE id = $1 FOR UPDATE', [id]);
        if (!locked.rows[0]) return null;
    }
    const { rows } = await db.query(`${MAINT_SELECT} WHERE m.id = $1`, [id]);
    return rows[0] ?? null;
}

/** Cost summary per asset (and project). Only APPROVED usage and COMPLETED maintenance count; posted/unposted are kept apart. */
export async function costSummary(db, { projectId, assetId, from, to }) {
    const values = [];
    const uc = ["u.status = 'approved'"];
    const mc = ["m.status = 'completed'", 'm.project_id IS NOT NULL'];
    const add = (value, usageClause, maintClause) => { values.push(value); uc.push(usageClause.replace('?', `$${values.length}`)); mc.push(maintClause.replace('?', `$${values.length}`)); };
    if (projectId) add(projectId, 'u.project_id = ?', 'm.project_id = ?');
    if (assetId) add(assetId, 'u.asset_id = ?', 'm.asset_id = ?');
    if (from) add(from, 'u.usage_date >= ?', 'COALESCE(m.completed_on, m.maintenance_date) >= ?');
    if (to) add(to, 'u.usage_date <= ?', 'COALESCE(m.completed_on, m.maintenance_date) <= ?');
    const { rows } = await db.query(
        `WITH usage_agg AS (
            SELECT u.asset_id, u.project_id, COUNT(*)::int AS usage_days, SUM(u.hours_worked) AS hours, SUM(COALESCE(u.overtime_hours, 0)) AS overtime, SUM(u.idle_hours) AS idle, SUM(u.breakdown_hours) AS breakdown,
                   SUM(u.fuel_litres) AS litres, SUM(COALESCE(u.rental_cost, 0)) AS rental, SUM(COALESCE(u.fuel_charge, 0)) AS fuel_charge,
                   SUM(COALESCE(u.total_cost, 0)) FILTER (WHERE u.posting_id IS NOT NULL) AS posted_usage, SUM(COALESCE(u.total_cost, 0)) FILTER (WHERE u.posting_id IS NULL) AS unposted_usage,
                   BOOL_OR(d.fuel_included) AS fuel_included
              FROM asset_usage u JOIN asset_deployments d ON d.id = u.deployment_id WHERE ${uc.join(' AND ')} GROUP BY u.asset_id, u.project_id),
         maint_agg AS (
            SELECT m.asset_id, m.project_id, SUM(COALESCE(m.actual_cost, 0)) AS maintenance,
                   SUM(COALESCE(m.actual_cost, 0)) FILTER (WHERE m.posting_id IS NOT NULL) AS posted_maint, SUM(COALESCE(m.actual_cost, 0)) FILTER (WHERE m.posting_id IS NULL) AS unposted_maint
              FROM asset_maintenance m WHERE ${mc.join(' AND ')} GROUP BY m.asset_id, m.project_id)
         SELECT COALESCE(ua.asset_id, ma.asset_id) AS asset_id, COALESCE(ua.project_id, ma.project_id) AS project_id, a.asset_code, a.name AS asset_name, a.ownership, p.name AS project_name,
                COALESCE(ua.usage_days, 0) AS usage_days, COALESCE(ua.hours, 0) AS hours, COALESCE(ua.overtime, 0) AS overtime, COALESCE(ua.idle, 0) AS idle, COALESCE(ua.breakdown, 0) AS breakdown,
                COALESCE(ua.litres, 0) AS litres, COALESCE(ua.rental, 0) AS rental, COALESCE(ua.fuel_charge, 0) AS fuel_charge, COALESCE(ma.maintenance, 0) AS maintenance,
                COALESCE(ua.posted_usage, 0) + COALESCE(ma.posted_maint, 0) AS posted, COALESCE(ua.unposted_usage, 0) + COALESCE(ma.unposted_maint, 0) AS unposted, COALESCE(ua.fuel_included, FALSE) AS fuel_included
           FROM usage_agg ua FULL JOIN maint_agg ma ON ma.asset_id = ua.asset_id AND ma.project_id = ua.project_id
           JOIN assets a ON a.id = COALESCE(ua.asset_id, ma.asset_id) JOIN projects p ON p.id = COALESCE(ua.project_id, ma.project_id) ORDER BY a.asset_code, p.name`, values);
    return rows.map((r) => {
        const total = Math.round((Number(r.rental) + Number(r.fuel_charge) + Number(r.maintenance)) * 100) / 100;
        return {
            asset_id: r.asset_id, project_id: r.project_id, asset_code: r.asset_code, asset_name: r.asset_name, ownership: r.ownership, project_name: r.project_name, usage_days: r.usage_days,
            hours_worked: Number(r.hours), overtime_hours: Number(r.overtime), idle_hours: Number(r.idle), breakdown_hours: Number(r.breakdown), fuel_litres: Number(r.litres),
            rental_cost: Number(r.rental), fuel_cost: Number(r.fuel_charge), maintenance_cost: Number(r.maintenance), total_cost: total,
            posted_amount: Number(r.posted), unposted_amount: Number(r.unposted), fuel_included: r.fuel_included,
        };
    });
}
