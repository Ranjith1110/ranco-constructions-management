import { worksOnBusinessData } from '../utils/companyScope.js';
import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import * as model from '../models/assetModel.js';
import * as projectModel from '../models/projectModel.js';
import { HttpError } from '../utils/httpError.js';
import { ASSET_OWNERSHIP, ASSET_STATUSES, MAINTENANCE_STATUSES, MAINTENANCE_TYPES, PAYMENT_MODES, RENTAL_UNITS } from '../utils/projectConstants.js';
import { withTransaction } from '../utils/transaction.js';
import { usageCost } from './assetCost.js';
import { paise, postTransaction } from './financeLedger.js';
import { canManage, canProcure, canViewFinance, loadProject, scopeEngineerId } from './projectAccess.js';
import * as v from './projectValidation.js';

// ONE service behind Assets (Register / Usage / Maintenance / Cost) and Projects -> Equipment.
// Usage cost is a CALCULATED operational cost. It becomes a ledger DEBIT only through postCosts (one posting = one ledger entry).

const bad = (status, message, code) => new HttpError(status, message, code);
const audit = (db, event, actor, projectId, detail, ip) => authModel.recordAudit(db, { event, actorId: actor.id, detail: { project_id: projectId ?? null, ...detail }, ip });
const optNum = (value, label, { max = 1e9, integerTenths = false } = {}) => {
    if (value === undefined || value === null || value === '') return null;
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0 || number > max) throw bad(400, `${label} must be a number of zero or more`);
    if (integerTenths && Math.round(number * 10) / 10 !== number) throw bad(400, `${label} can have one decimal place`);
    return number;
};
const money = (value, label) => (value === undefined || value === null || value === '' ? null : v.money(value, label));
const flag = (value) => value === true || value === 'true' || value === '1';
const showMoney = (user) => canViewFinance(user);
const sameRound = (a, b) => Math.round(a * 100) / 100 === Math.round(b * 100) / 100;

// ---- register -------------------------------------------------------------------------------------------------------

export async function listAssets(user, query) {
    if (query.status && !ASSET_STATUSES.includes(query.status)) throw bad(400, 'Status is not valid');
    if (query.ownership && !ASSET_OWNERSHIP.includes(query.ownership)) throw bad(400, 'Ownership is not valid');
    const rows = await model.listAssets(pool, { ...query, escapeLike: projectModel.escapeLike });
    return rows.map((r) => model.presentAsset(r, { showMoney: showMoney(user) }));
}

export async function getAsset(user, id) {
    const row = await model.getAsset(pool, id);
    if (!row) throw bad(404, 'Asset not found');
    const money = showMoney(user);
    const [deployments, maintenance, costs] = await Promise.all([
        model.deployments(pool, { assetId: id }), model.listMaintenance(pool, { assetId: id }), money ? model.costSummary(pool, { assetId: id }) : Promise.resolve(null),
    ]);
    return {
        asset: model.presentAsset(row, { showMoney: money }),
        deployments: deployments.map((d) => model.presentDeployment(d, { showMoney: money })),
        maintenance: maintenance.map((m) => model.presentMaintenance(m, { showMoney: money })),
        costs,
    };
}

function assetFields(body, { partial }) {
    const out = {};
    const has = (key) => !partial || body[key] !== undefined;
    if (has('name')) out.name = v.text(body.name, 'Asset name', { max: 200, required: true });
    for (const [key, label, max] of [['category', 'Category', 100], ['equipment_type', 'Equipment type', 100], ['make', 'Make', 100], ['model', 'Model', 100], ['registration_no', 'Registration number', 60], ['serial_no', 'Serial number', 100], ['current_location', 'Location', 200], ['notes', 'Notes', 2000]]) {
        if (has(key)) out[key] = v.text(body[key], label, { max });
    }
    if (has('ownership')) out.ownership = body.ownership === undefined || body.ownership === '' ? 'owned' : v.oneOf(body.ownership, 'Ownership', ASSET_OWNERSHIP);
    if (has('purchase_date')) out.purchase_date = body.purchase_date ? v.date(body.purchase_date, 'Purchase date') : null;
    if (has('purchase_value')) out.purchase_value = money(body.purchase_value, 'Purchase value');
    if (has('rental_rate')) out.rental_rate = money(body.rental_rate, 'Rental rate');
    if (has('rental_unit')) out.rental_unit = body.rental_unit ? v.oneOf(body.rental_unit, 'Rental billing unit', RENTAL_UNITS) : null;
    if (has('included_hours')) { out.included_hours = optNum(body.included_hours, 'Included hours', { max: 24 }); if (out.included_hours === 0) throw bad(400, 'Included hours must be more than zero'); }
    if (has('overtime_rate')) out.overtime_rate = money(body.overtime_rate, 'Overtime rate');
    if (has('fuel_included')) out.fuel_included = flag(body.fuel_included);
    if (has('hour_meter')) out.hour_meter = optNum(body.hour_meter, 'Hour meter', { integerTenths: true }) ?? 0;
    return out;
}

function checkRental(f) {
    if (f.ownership && f.ownership !== 'owned' && (f.rental_rate === null || f.rental_rate === undefined || !f.rental_unit)) throw bad(400, 'A rented or leased asset needs a rental rate and billing unit');
}

export async function createAsset(actor, body, ip) {
    if (!canProcure(actor)) throw bad(403, 'Only an admin, project manager or procurement officer can register assets');
    v.requireBody(body);
    const f = assetFields(body, { partial: false });
    checkRental(f);
    // Checked first so a duplicate does not burn an asset code (the unique index still guards a race).
    if (f.registration_no && (await pool.query('SELECT 1 FROM assets WHERE LOWER(registration_no) = LOWER($1)', [f.registration_no])).rows[0]) throw bad(409, 'An asset with this registration number already exists', 'DUPLICATE_ASSET');
    try {
        const { rows } = await pool.query(
            `INSERT INTO assets (asset_code, name, category, equipment_type, make, model, registration_no, serial_no, ownership, purchase_date, purchase_value, rental_rate, rental_unit, included_hours, overtime_rate, fuel_included, current_location, hour_meter, notes, created_by)
             VALUES ('AST-' || LPAD(nextval('asset_code_seq')::text, 4, '0'), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19) RETURNING id`,
            [f.name, f.category, f.equipment_type, f.make, f.model, f.registration_no, f.serial_no, f.ownership, f.purchase_date, f.purchase_value, f.rental_rate, f.rental_unit, f.included_hours, f.overtime_rate, f.fuel_included ?? false, f.current_location, f.hour_meter ?? 0, f.notes, actor.id]);
        await audit(pool, 'asset_created', actor, null, { asset_id: rows[0].id }, ip);
        return model.presentAsset(await model.getAsset(pool, rows[0].id), { showMoney: true });
    } catch (error) {
        if (error.code === '23505') throw bad(409, 'An asset with this registration number already exists', 'DUPLICATE_ASSET');
        throw error;
    }
}

export async function syncStatus(db, assetId) {
    const { rows } = await db.query(
        `SELECT a.status, EXISTS (SELECT 1 FROM asset_deployments d WHERE d.asset_id = a.id AND d.status = 'active') AS deployed,
                EXISTS (SELECT 1 FROM asset_maintenance m WHERE m.asset_id = a.id AND m.status = 'in_progress') AS repairing FROM assets a WHERE a.id = $1`, [assetId]);
    const cur = rows[0];
    if (!cur || ['inactive', 'retired'].includes(cur.status)) return;
    const next = cur.repairing ? 'maintenance' : cur.deployed ? 'deployed' : 'available';
    if (next !== cur.status) await db.query('UPDATE assets SET status = $2, updated_at = clock_timestamp() WHERE id = $1', [assetId, next]);
}

export async function updateAsset(actor, id, body, ip) {
    if (!canProcure(actor)) throw bad(403, 'Only an admin, project manager or procurement officer can edit assets');
    v.requireBody(body);
    const f = assetFields(body, { partial: true });
    const status = body.status === undefined ? undefined : v.oneOf(body.status, 'Status', ['available', 'inactive', 'retired']);
    return withTransaction(async (db) => {
        const cur = await model.getAsset(db, id, { lock: true });
        if (!cur) throw bad(404, 'Asset not found');
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (cur.status === 'retired') throw bad(409, 'A retired asset cannot be changed', 'RETIRED');
        checkRental({ ...f, ownership: f.ownership ?? cur.ownership, rental_rate: f.rental_rate !== undefined ? f.rental_rate : cur.rental_rate, rental_unit: f.rental_unit !== undefined ? f.rental_unit : cur.rental_unit });
        if (f.hour_meter !== undefined && f.hour_meter < Number(cur.hour_meter)) throw bad(422, 'The hour meter cannot be reduced below the latest recorded reading', 'METER_REDUCTION');
        if (status && status !== cur.status) {
            if (status === 'available' && cur.status !== 'inactive') throw bad(409, `A ${cur.status} asset cannot be set to available directly`);
            if (['inactive', 'retired'].includes(status)) {
                if (cur.deployment_id) throw bad(409, 'Return the asset from its project before changing its status', 'DEPLOYED');
                if (cur.open_maintenance) throw bad(409, 'Close the open maintenance records first', 'OPEN_MAINTENANCE');
            }
            f.status = status;
        }
        const entries = Object.entries(f);
        if (!entries.length) return { asset: model.presentAsset(cur, { showMoney: true }) };
        try {
            await db.query(`UPDATE assets SET ${entries.map(([k], i) => `${k} = $${i + 2}`).join(', ')}, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [id, ...entries.map(([, val]) => val)]);
        } catch (error) {
            if (error.code === '23505') throw bad(409, 'An asset with this registration number already exists', 'DUPLICATE_ASSET');
            throw error;
        }
        if (f.status === 'available') await syncStatus(db, id);
        await audit(db, 'asset_updated', actor, null, { asset_id: id, fields: Object.keys(f) }, ip);
        return { asset: model.presentAsset(await model.getAsset(db, id), { showMoney: true }) };
    });
}

// ---- deployment -----------------------------------------------------------------------------------------------------

export async function deploy(actor, assetId, body, ip) {
    v.requireBody(body);
    const projectId = v.id(Number(body.project_id), 'Project');
    const project = await loadProject(pool, actor, projectId, 'manage');
    if (['Completed', 'Cancelled'].includes(project.status)) throw bad(409, `Equipment cannot be deployed to a ${project.status.toLowerCase()} project`, 'PROJECT_CLOSED');
    const deployedOn = v.date(body.deployed_on ?? v.today(), 'Deployment date');
    if (deployedOn > v.today(30)) throw bad(400, 'Deployment date cannot be more than 30 days ahead');
    const expected = body.expected_return ? v.date(body.expected_return, 'Expected return') : null;
    if (expected && expected < deployedOn) throw bad(400, 'Expected return cannot be before the deployment date');
    const responsible = body.responsible_user_id ? v.id(Number(body.responsible_user_id), 'Responsible user') : null;
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
        const asset = await model.getAsset(db, assetId, { lock: true });
        if (!asset) throw bad(404, 'Asset not found');
        if (asset.deployment_id) throw bad(409, `${asset.name} is already deployed to ${asset.deployed_project_name}. Return it first.`, 'ALREADY_DEPLOYED');
        if (asset.status !== 'available') throw bad(409, `${asset.name} is ${asset.status === 'maintenance' ? 'under maintenance' : asset.status} and cannot be deployed`, 'NOT_AVAILABLE');
        const meter = body.initial_meter === undefined || body.initial_meter === '' ? Number(asset.hour_meter) : optNum(body.initial_meter, 'Initial meter', { integerTenths: true });
        if (meter < Number(asset.hour_meter)) throw bad(422, `The initial meter cannot be below the asset's latest reading (${Number(asset.hour_meter)})`, 'METER_REDUCTION');
        if (responsible) {
            const u = await db.query(`SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL AND role IN ('admin', 'project_manager', 'site_engineer') AND ${worksOnBusinessData()}`, [responsible]);
            if (!u.rows[0]) throw bad(400, 'Choose a valid responsible user');
        }
        // Rental terms are snapshotted: later edits to the asset never change the cost of past deployments.
        const t = { rate: body.rental_rate !== undefined && body.rental_rate !== '' ? v.money(body.rental_rate, 'Rental rate') : asset.rental_rate === null ? null : Number(asset.rental_rate), unit: body.rental_unit ? v.oneOf(body.rental_unit, 'Rental billing unit', RENTAL_UNITS) : asset.rental_unit };
        if (asset.ownership !== 'owned' && (t.rate === null || !t.unit)) throw bad(400, 'A rented asset needs a rental rate and billing unit', 'RENTAL_TERMS');
        const { rows } = await db.query(
            `INSERT INTO asset_deployments (asset_id, project_id, deployed_on, expected_return, initial_meter, ownership, rental_rate, rental_unit, included_hours, overtime_rate, fuel_included, responsible_user_id, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
            [assetId, projectId, deployedOn, expected, meter, asset.ownership, t.rate, t.unit, asset.included_hours, asset.overtime_rate, asset.fuel_included, responsible, actor.id]);
        await db.query("UPDATE assets SET status = 'deployed', current_location = $2, hour_meter = GREATEST(hour_meter, $3), version = version + 1, updated_at = clock_timestamp() WHERE id = $1", [assetId, project.name, meter]);
        await audit(db, 'asset_deployed', actor, projectId, { asset_id: assetId, deployment_id: rows[0].id }, ip);
        return { deployment: model.presentDeployment((await model.deployments(db, { assetId, status: 'active' }))[0], { showMoney: true }) };
    });
}

export async function returnAsset(actor, assetId, body, ip) {
    v.requireBody(body ?? {});
    return withTransaction(async (db) => {
        const asset = await model.getAsset(db, assetId, { lock: true });
        if (!asset) throw bad(404, 'Asset not found');
        if (!asset.deployment_id) throw bad(409, 'The asset is not deployed', 'NOT_DEPLOYED');
        await loadProject(db, actor, asset.deployed_project_id, 'manage');
        const dep = (await db.query('SELECT * FROM asset_deployments WHERE id = $1 FOR UPDATE', [asset.deployment_id])).rows[0];
        const returnedOn = v.date(body.returned_on ?? v.today(), 'Return date');
        if (returnedOn > v.today()) throw bad(400, 'Return date cannot be in the future');
        if (returnedOn < asset.deployed_on) throw bad(400, 'Return date cannot be before the deployment date');
        const last = (await db.query("SELECT MAX(usage_date)::text AS d FROM asset_usage WHERE deployment_id = $1 AND status <> 'rejected'", [dep.id])).rows[0].d;
        if (last && returnedOn < last) throw bad(400, `The asset has usage logged until ${last}. The return date cannot be earlier.`, 'USAGE_AFTER_RETURN');
        const meter = body.return_meter === undefined || body.return_meter === '' ? null : optNum(body.return_meter, 'Return meter', { integerTenths: true });
        if (meter !== null && meter < Number(dep.initial_meter)) throw bad(422, 'The return meter cannot be below the initial meter', 'METER_REDUCTION');
        await db.query("UPDATE asset_deployments SET status = 'returned', returned_on = $2, return_meter = $3, returned_by = $4 WHERE id = $1", [dep.id, returnedOn, meter, actor.id]);
        if (meter !== null) await db.query('UPDATE assets SET hour_meter = GREATEST(hour_meter, $2) WHERE id = $1', [assetId, meter]);
        await db.query("UPDATE assets SET current_location = NULL, version = version + 1, updated_at = clock_timestamp() WHERE id = $1", [assetId]);
        await syncStatus(db, assetId);
        await audit(db, 'asset_returned', actor, dep.project_id, { asset_id: assetId, deployment_id: dep.id }, ip);
        return { asset: model.presentAsset(await model.getAsset(db, assetId), { showMoney: true }) };
    });
}

export async function projectEquipment(user, projectId) {
    await loadProject(pool, user, projectId);
    const money = showMoney(user);
    const [active, returned, costs] = await Promise.all([
        model.deployments(pool, { projectId, status: 'active' }), model.deployments(pool, { projectId, status: 'returned' }), money ? model.costSummary(pool, { projectId }) : Promise.resolve(null),
    ]);
    const byAsset = Object.fromEntries((costs ?? []).map((c) => [c.asset_id, c]));
    const sum = (key) => Math.round((costs ?? []).reduce((t, c) => t + c[key] * 100, 0)) / 100;
    return {
        equipment: active.map((d) => ({ ...model.presentDeployment(d, { showMoney: money }), cost: byAsset[d.asset_id] ?? null })),
        returned: returned.map((d) => ({ ...model.presentDeployment(d, { showMoney: money }), cost: byAsset[d.asset_id] ?? null })),
        summary: money ? { total_cost: sum('total_cost'), posted_amount: sum('posted_amount'), unposted_amount: sum('unposted_amount'), hours_worked: sum('hours_worked') } : null,
    };
}

// ---- usage ----------------------------------------------------------------------------------------------------------

function usageFields(body) {
    const hours = optNum(body.hours_worked, 'Hours worked', { max: 24 });
    const idle = optNum(body.idle_hours, 'Idle hours', { max: 24 }) ?? 0;
    const breakdown = optNum(body.breakdown_hours, 'Breakdown hours', { max: 24 }) ?? 0;
    const start = optNum(body.meter_start, 'Meter start', { integerTenths: true });
    const end = optNum(body.meter_end, 'Meter end', { integerTenths: true });
    if ((start === null) !== (end === null)) throw bad(400, 'Enter both the meter start and the meter end, or neither');
    if (start !== null && end < start) throw bad(400, 'Meter end cannot be less than meter start', 'METER_ORDER');
    const meterHours = start === null ? null : Math.round((end - start) * 100) / 100;
    if (meterHours !== null && meterHours > 24) throw bad(400, 'A single day cannot exceed 24 meter hours');
    let worked = hours;
    let reason = v.text(body.variance_reason, 'Variance reason', { max: 1000 });
    if (worked === null) {
        if (meterHours === null) throw bad(400, 'Enter the hours worked, or both meter readings');
        worked = meterHours;
    } else if (meterHours !== null && !sameRound(worked, meterHours) && Math.abs(worked - meterHours) > 0.05 && !reason) {
        throw bad(400, `The hours worked (${worked}) differ from the meter hours (${meterHours}). Enter a reason for the difference.`, 'VARIANCE_REASON');
    }
    if (meterHours !== null && Math.abs(worked - meterHours) <= 0.05) reason = null;
    return {
        operator_name: v.text(body.operator_name, 'Operator name', { max: 150 }), meter_start: start, meter_end: end, hours_worked: worked, idle_hours: idle, breakdown_hours: breakdown,
        fuel_litres: optNum(body.fuel_litres, 'Fuel quantity', { max: 100000 }) ?? 0, fuel_cost: money(body.fuel_cost, 'Fuel cost') ?? 0, variance_reason: reason, remarks: v.text(body.remarks, 'Remarks', { max: 2000 }),
    };
}

async function findDeployment(db, assetId, projectId, date) {
    const { rows } = await db.query(
        `SELECT id FROM asset_deployments WHERE asset_id = $1 AND project_id = $2 AND deployed_on <= $3 AND (returned_on IS NULL OR returned_on >= $3) ORDER BY id DESC LIMIT 1`, [assetId, projectId, date]);
    return rows[0]?.id ?? null;
}

export async function submitUsage(actor, body, requestKey, ip) {
    v.requireBody(body);
    const projectId = v.id(Number(body.project_id), 'Project');
    await loadProject(pool, actor, projectId, 'track');
    const assetId = v.id(Number(body.asset_id), 'Equipment');
    const date = v.date(body.usage_date ?? v.today(), 'Usage date');
    if (date > v.today()) throw bad(400, 'Usage cannot be logged for a future date');
    const phaseId = body.phase_id ? v.id(Number(body.phase_id), 'Phase') : null;
    const f = usageFields(body);
    const key = v.requestKey(requestKey);
    try {
        return await withTransaction(async (db) => {
            if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
            if (key) {
                const dup = await db.query('SELECT id FROM asset_usage WHERE submitted_by = $1 AND client_request_id = $2', [actor.id, key]);
                if (dup.rows[0]) return { usage: model.presentUsage(await model.getUsage(db, dup.rows[0].id), { showMoney: showMoney(actor) }), created: false };
            }
            if (phaseId && !await projectModel.getPhase(db, projectId, phaseId)) throw bad(400, 'The linked phase does not belong to this project');
            if (!(await db.query('SELECT 1 FROM assets WHERE id = $1', [assetId])).rows[0]) throw bad(404, 'Equipment not found');
            const deploymentId = await findDeployment(db, assetId, projectId, date);
            if (!deploymentId) throw bad(422, 'This equipment was not deployed to the project on the usage date', 'NOT_DEPLOYED');
            const { rows } = await db.query(
                `INSERT INTO asset_usage (asset_id, project_id, deployment_id, phase_id, usage_date, operator_name, meter_start, meter_end, hours_worked, idle_hours, breakdown_hours, fuel_litres, fuel_cost, variance_reason, remarks, submitted_by, client_request_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id`,
                [assetId, projectId, deploymentId, phaseId, date, f.operator_name, f.meter_start, f.meter_end, f.hours_worked, f.idle_hours, f.breakdown_hours, f.fuel_litres, f.fuel_cost, f.variance_reason, f.remarks, actor.id, key ?? null]);
            await audit(db, 'asset_usage_submitted', actor, projectId, { usage_id: rows[0].id, asset_id: assetId }, ip);
            return { usage: model.presentUsage(await model.getUsage(db, rows[0].id), { showMoney: showMoney(actor) }), created: true };
        });
    } catch (error) {
        if (error.code === '23505') throw bad(409, 'Usage for this equipment is already logged for that date', 'DUPLICATE_USAGE');
        throw error;
    }
}

export async function updateUsage(actor, id, body, ip) {
    v.requireBody(body);
    const existing = await model.getUsage(pool, id);
    if (!existing) throw bad(404, 'Usage record not found');
    await loadProject(pool, actor, existing.project_id, 'track');
    if (existing.status === 'approved') throw bad(409, 'An approved usage record cannot be edited', 'APPROVED');
    const f = usageFields({ ...existing, ...body, meter_start: body.meter_start ?? existing.meter_start, meter_end: body.meter_end ?? existing.meter_end });
    const phaseId = body.phase_id === undefined ? existing.phase_id : (body.phase_id ? v.id(Number(body.phase_id), 'Phase') : null);
    return withTransaction(async (db) => {
        const cur = await model.getUsage(db, id, { lock: true });
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (cur.status === 'approved') throw bad(409, 'An approved usage record cannot be edited', 'APPROVED');
        if (actor.role === 'site_engineer' && cur.submitted_by !== actor.id) throw bad(403, 'You can only edit usage you submitted');
        if (phaseId && !await projectModel.getPhase(db, cur.project_id, phaseId)) throw bad(400, 'The linked phase does not belong to this project');
        await db.query(
            `UPDATE asset_usage SET phase_id = $2, operator_name = $3, meter_start = $4, meter_end = $5, hours_worked = $6, idle_hours = $7, breakdown_hours = $8, fuel_litres = $9, fuel_cost = $10,
                    variance_reason = $11, remarks = $12, status = 'pending', rejection_reason = NULL, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`,
            [id, phaseId, f.operator_name, f.meter_start, f.meter_end, f.hours_worked, f.idle_hours, f.breakdown_hours, f.fuel_litres, f.fuel_cost, f.variance_reason, f.remarks]);
        await audit(db, 'asset_usage_updated', actor, cur.project_id, { usage_id: id }, ip);
        return { usage: model.presentUsage(await model.getUsage(db, id), { showMoney: showMoney(actor) }) };
    }).catch((error) => {
        if (error.code === '23505') throw bad(409, 'Usage for this equipment is already logged for that date', 'DUPLICATE_USAGE');
        throw error;
    });
}

export async function listUsage(user, query) {
    let projectId;
    if (query.project_id) { projectId = v.id(Number(query.project_id), 'Project'); await loadProject(pool, user, projectId); }
    if (query.status && !['pending', 'approved', 'rejected'].includes(query.status)) throw bad(400, 'Status is not valid');
    const rows = await model.listUsage(pool, { projectId, assetId: query.asset_id ? v.id(Number(query.asset_id), 'Equipment') : undefined, status: query.status, from: query.from, to: query.to, engineerId: scopeEngineerId(user) });
    return rows.map((r) => model.presentUsage(r, { showMoney: showMoney(user) }));
}

/** Approve or reject (admin and project manager). The cost is calculated ONCE, from the deployment's snapshotted terms. */
export async function reviewUsage(actor, id, decision, body, ip) {
    const existing = await model.getUsage(pool, id);
    if (!existing) throw bad(404, 'Usage record not found');
    await loadProject(pool, actor, existing.project_id, 'manage');
    const reason = decision === 'reject' ? v.text(body?.reason, 'Rejection reason', { max: 1000, required: true }) : null;
    return withTransaction(async (db) => {
        const cur = await model.getUsage(db, id, { lock: true });
        const expected = v.version(body ?? {});
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (cur.status !== 'pending') throw bad(409, `This usage record is already ${cur.status}`, 'ALREADY_REVIEWED');
        if (decision === 'reject') {
            await db.query("UPDATE asset_usage SET status = 'rejected', rejection_reason = $2, reviewed_by = $3, reviewed_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp() WHERE id = $1", [id, reason, actor.id]);
        } else {
            const dep = (await db.query('SELECT ownership, rental_rate, rental_unit, included_hours, overtime_rate, fuel_included FROM asset_deployments WHERE id = $1', [cur.deployment_id])).rows[0];
            const cost = usageCost(dep, { hours: cur.hours_worked, fuelCost: cur.fuel_cost });
            await db.query(
                `UPDATE asset_usage SET status = 'approved', overtime_hours = $2, rental_cost = $3, fuel_charge = $4, total_cost = $5, reviewed_by = $6, reviewed_at = clock_timestamp(), rejection_reason = NULL,
                        version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [id, cost.overtime_hours, cost.rental_cost, cost.fuel_charge, cost.total_cost, actor.id]);
            // The authoritative meter only moves forward: back-dated usage never lowers it.
            if (cur.meter_end !== null) await db.query('UPDATE assets SET hour_meter = GREATEST(hour_meter, $2), updated_at = clock_timestamp() WHERE id = $1', [cur.asset_id, cur.meter_end]);
        }
        await audit(db, `asset_usage_${decision}d`, actor, cur.project_id, { usage_id: id }, ip);
        return { usage: model.presentUsage(await model.getUsage(db, id), { showMoney: true }) };
    });
}

// ---- maintenance ----------------------------------------------------------------------------------------------------

const TRANSITIONS = { scheduled: ['in_progress', 'completed', 'cancelled'], in_progress: ['completed', 'cancelled'], completed: [], cancelled: [] };

export async function listMaintenance(user, query) {
    let projectId;
    if (query.project_id) { projectId = v.id(Number(query.project_id), 'Project'); await loadProject(pool, user, projectId); }
    if (query.status && !MAINTENANCE_STATUSES.includes(query.status)) throw bad(400, 'Status is not valid');
    const rows = await model.listMaintenance(pool, { assetId: query.asset_id ? v.id(Number(query.asset_id), 'Asset') : undefined, projectId, status: query.status, engineerId: scopeEngineerId(user) });
    return rows.map((r) => model.presentMaintenance(r, { showMoney: showMoney(user) }));
}

export async function createMaintenance(actor, body, ip) {
    v.requireBody(body);
    const usageId = body.usage_id ? v.id(Number(body.usage_id), 'Usage record') : null;
    let usage = null;
    if (usageId) {
        usage = await model.getUsage(pool, usageId);
        if (!usage) throw bad(404, 'Usage record not found');
        await loadProject(pool, actor, usage.project_id, 'track');
    } else if (!canProcure(actor) && !canManage(actor)) throw bad(403, 'You do not have permission to record maintenance');
    const assetId = usage ? usage.asset_id : v.id(Number(body.asset_id), 'Asset');
    const projectId = usage ? usage.project_id : (body.project_id ? v.id(Number(body.project_id), 'Project') : null);
    if (projectId && !usage) await loadProject(pool, actor, projectId, 'manage');
    if (usage && !(Number(usage.breakdown_hours) > 0)) throw bad(400, 'This usage record has no breakdown time to link a maintenance record to', 'NO_BREAKDOWN');
    const type = usage ? 'breakdown' : v.oneOf(body.maintenance_type, 'Maintenance type', MAINTENANCE_TYPES);
    const date = v.date(body.maintenance_date ?? (usage ? usage.usage_day : v.today()), 'Maintenance date');
    const status = body.status === undefined || body.status === '' ? 'scheduled' : v.oneOf(body.status, 'Status', MAINTENANCE_STATUSES);
    const est = money(body.estimated_cost, 'Estimated cost');
    const actual = money(body.actual_cost, 'Actual cost');
    if (status === 'completed' && actual === null) throw bad(400, 'Enter the actual cost (use 0 if there was none) to complete the record');
    try {
        return await withTransaction(async (db) => {
            const asset = await model.getAsset(db, assetId, { lock: true });
            if (!asset) throw bad(404, 'Asset not found');
            if (asset.status === 'retired') throw bad(409, 'A retired asset cannot take new maintenance');
            const { rows } = await db.query(
                `INSERT INTO asset_maintenance (asset_id, project_id, usage_id, maintenance_type, issue, maintenance_date, service_provider, estimated_cost, actual_cost, meter_reading, status, notes, completed_on, created_by)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
                [assetId, projectId, usageId, type, v.text(body.issue, 'Reported issue', { max: 2000 }), date, v.text(body.service_provider, 'Service provider', { max: 150 }), est, actual,
                    optNum(body.meter_reading, 'Meter reading', { integerTenths: true }), status, v.text(body.notes, 'Notes', { max: 2000 }), status === 'completed' ? date : null, actor.id]);
            await syncStatus(db, assetId);
            await audit(db, 'asset_maintenance_created', actor, projectId, { maintenance_id: rows[0].id, asset_id: assetId }, ip);
            return { maintenance: model.presentMaintenance(await model.getMaintenance(db, rows[0].id), { showMoney: showMoney(actor) }) };
        });
    } catch (error) {
        if (error.code === '23505') throw bad(409, 'A maintenance record already exists for this usage event', 'DUPLICATE_MAINTENANCE');
        throw error;
    }
}

export async function updateMaintenance(actor, id, body, ip) {
    v.requireBody(body);
    if (!canProcure(actor)) throw bad(403, 'Only an admin, project manager or procurement officer can update maintenance');
    return withTransaction(async (db) => {
        const cur = await model.getMaintenance(db, id, { lock: true });
        if (!cur) throw bad(404, 'Maintenance record not found');
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (['completed', 'cancelled'].includes(cur.status)) throw bad(409, `A ${cur.status} maintenance record cannot be changed`, 'FINAL');
        const sets = {};
        if (body.issue !== undefined) sets.issue = v.text(body.issue, 'Reported issue', { max: 2000 });
        if (body.service_provider !== undefined) sets.service_provider = v.text(body.service_provider, 'Service provider', { max: 150 });
        if (body.notes !== undefined) sets.notes = v.text(body.notes, 'Notes', { max: 2000 });
        if (body.estimated_cost !== undefined) sets.estimated_cost = money(body.estimated_cost, 'Estimated cost');
        if (body.actual_cost !== undefined) sets.actual_cost = money(body.actual_cost, 'Actual cost');
        if (body.meter_reading !== undefined) sets.meter_reading = optNum(body.meter_reading, 'Meter reading', { integerTenths: true });
        if (body.status !== undefined && body.status !== cur.status) {
            const to = v.oneOf(body.status, 'Status', MAINTENANCE_STATUSES);
            if (!TRANSITIONS[cur.status].includes(to)) throw bad(409, `Cannot move from ${cur.status.replace('_', ' ')} to ${to.replace('_', ' ')}`, 'INVALID_TRANSITION');
            if (to === 'completed' && (sets.actual_cost ?? cur.actual_cost) === null) throw bad(400, 'Enter the actual cost (use 0 if there was none) to complete the record');
            sets.status = to;
            if (to === 'completed') { sets.completed_on = v.date(body.completed_on ?? v.today(), 'Completion date'); }
        }
        const entries = Object.entries(sets);
        if (!entries.length) return { maintenance: model.presentMaintenance(cur, { showMoney: true }) };
        await db.query(`UPDATE asset_maintenance SET ${entries.map(([k], i) => `${k} = $${i + 2}`).join(', ')}, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [id, ...entries.map(([, val]) => val)]);
        if (sets.meter_reading !== undefined && sets.meter_reading !== null) await db.query('UPDATE assets SET hour_meter = GREATEST(hour_meter, $2) WHERE id = $1', [cur.asset_id, sets.meter_reading]);
        await db.query('SELECT 1 FROM assets WHERE id = $1 FOR UPDATE', [cur.asset_id]);
        await syncStatus(db, cur.asset_id);
        await audit(db, 'asset_maintenance_updated', actor, cur.project_id, { maintenance_id: id, status: sets.status }, ip);
        return { maintenance: model.presentMaintenance(await model.getMaintenance(db, id), { showMoney: true }) };
    });
}

// ---- cost and posting -----------------------------------------------------------------------------------------------

export async function costs(user, query) {
    if (!canViewFinance(user)) throw bad(403, 'You do not have permission to view equipment costs');
    if (query.project_id) await loadProject(pool, user, v.id(Number(query.project_id), 'Project'), 'finance');
    const rows = await model.costSummary(pool, { projectId: query.project_id ? Number(query.project_id) : undefined, assetId: query.asset_id ? v.id(Number(query.asset_id), 'Asset') : undefined, from: query.from, to: query.to });
    const sum = (key) => Math.round(rows.reduce((t, r) => t + r[key] * 100, 0)) / 100;
    return { rows, totals: { total_cost: sum('total_cost'), posted_amount: sum('posted_amount'), unposted_amount: sum('unposted_amount'), hours_worked: sum('hours_worked'), fuel_litres: sum('fuel_litres') } };
}

/** Records the approved, not-yet-posted equipment cost of a project as ONE finance payment (one ledger DEBIT, category equipment). */
export async function postCosts(actor, projectId, body, requestKey, ip) {
    await loadProject(pool, actor, projectId, 'pay');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const assetId = body.asset_id ? v.id(Number(body.asset_id), 'Equipment') : null;
    const paidOn = v.date(body.paid_on ?? v.today(), 'Payment date');
    if (paidOn > v.today()) throw bad(400, 'Payment date cannot be in the future');
    const mode = v.oneOf(body.payment_mode, 'Payment mode', PAYMENT_MODES);
    const reference = v.text(body.reference, 'Reference', { max: 100 });
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
        if (key) {
            const dup = await db.query('SELECT id, amount, voucher_no FROM asset_cost_postings WHERE posted_by = $1 AND client_request_id = $2', [actor.id, key]);
            if (dup.rows[0]) return { created: false, posting_id: dup.rows[0].id, amount: Number(dup.rows[0].amount), voucher_no: dup.rows[0].voucher_no };
        }
        const filter = assetId ? 'AND asset_id = $2' : '';
        const params = assetId ? [projectId, assetId] : [projectId];
        const usage = (await db.query(`SELECT id, total_cost FROM asset_usage WHERE project_id = $1 AND status = 'approved' AND posting_id IS NULL AND COALESCE(total_cost, 0) > 0 ${filter} FOR UPDATE`, params)).rows;
        const maint = (await db.query(`SELECT id, actual_cost FROM asset_maintenance WHERE project_id = $1 AND status = 'completed' AND posting_id IS NULL AND COALESCE(actual_cost, 0) > 0 ${filter} FOR UPDATE`, params)).rows;
        const total = usage.reduce((t, r) => t + paise(r.total_cost), 0) + maint.reduce((t, r) => t + paise(r.actual_cost), 0);
        if (total <= 0) throw bad(422, 'There is no approved, unposted equipment cost to post', 'NOTHING_TO_POST');
        const amount = total / 100;
        const posting = (await db.query(
            `INSERT INTO asset_cost_postings (project_id, asset_id, amount, paid_on, payment_mode, reference, client_request_id, posted_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
            [projectId, assetId, amount, paidOn, mode, reference, key ?? null, actor.id])).rows[0];
        if (usage.length) await db.query('UPDATE asset_usage SET posting_id = $2 WHERE id = ANY($1::int[])', [usage.map((r) => r.id), posting.id]);
        if (maint.length) await db.query('UPDATE asset_maintenance SET posting_id = $2 WHERE id = ANY($1::int[])', [maint.map((r) => r.id), posting.id]);
        const entry = await postTransaction(db, {
            projectId, direction: 'DEBIT', category: 'equipment', amount, date: paidOn, sourceModule: 'asset_posting', sourceId: posting.id,
            description: `Equipment cost posting · ${usage.length} usage / ${maint.length} maintenance record(s)`, paymentMode: mode, reference, party: 'Equipment', actorId: actor.id,
        });
        await db.query('UPDATE asset_cost_postings SET voucher_no = $2 WHERE id = $1', [posting.id, entry.voucher_no]);
        await audit(db, 'asset_costs_posted', actor, projectId, { posting_id: posting.id, amount, usage: usage.length, maintenance: maint.length }, ip);
        return { created: true, posting_id: posting.id, amount, voucher_no: entry.voucher_no, usage_count: usage.length, maintenance_count: maint.length };
    });
}
