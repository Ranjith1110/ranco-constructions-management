import { worksOnBusinessData } from '../utils/companyScope.js';
import pool from '../config/db.js';
import { PERMISSIONS, isRefused } from '../config/permissionCatalog.js';
import { NOTIFICATION_EVENTS } from '../config/notificationRegistry.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/httpError.js';
import { canViewFinance } from './projectAccess.js';

// In-app notifications (messages for authorised recipients). Created from committed application events on the same
// connection as the event, so a rolled-back action creates no notification.
// Audit Trail = immutable history. Notifications = personal, can be read or archived, never expose amounts or confidential detail.

const FINANCE_EVENTS = new Set(['change_order_approved', 'change_order_rejected']);

/** Builds the messages an event produces, or [] when it is not a notifiable event. */
const NOTIFIABLE = new Set(['project_status_auto', 'project_progress_posted', 'project_phase_updated', ...FINANCE_EVENTS]);

async function describe(db, event, detail) {
    if (!NOTIFIABLE.has(event)) return [];
    const projectId = Number(detail?.project_id);
    if (!Number.isInteger(projectId)) return [];
    const project = (await db.query('SELECT id, name, site_engineer_id FROM projects WHERE id = $1 AND deleted_at IS NULL', [projectId])).rows[0];
    if (!project) return [];
    const base = { projectId, engineerId: project.site_engineer_id, entityType: 'project', entityId: String(projectId) };
    if (event === 'project_status_auto') {
        if (detail.to === 'Completed') return [{ ...base, type: 'project_completed', title: 'Project completed', message: `${project.name} reached 100% and is now Completed.`, key: `completed:${projectId}:${detail.completion ?? ''}:${Date.now()}` }];
        if (detail.from === 'Completed') return [{ ...base, type: 'project_reopened', title: 'Project reopened', message: `${project.name} was reopened because phase progress dropped below 100%.`, key: `reopened:${projectId}:${Date.now()}` }];
        return [];
    }
    if (event === 'project_progress_posted' || event === 'project_phase_updated') {
        const phase = (await db.query('SELECT id, name, health, status FROM project_phases WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL', [detail.phase_id, projectId])).rows[0];
        if (!phase || phase.status === 'completed' || !['blocked', 'delayed'].includes(phase.health)) return [];
        const blocked = phase.health === 'blocked';
        return [{ ...base, type: blocked ? 'phase_blocked' : 'phase_delayed', entityType: 'phase', entityId: String(phase.id), title: blocked ? 'Phase blocked' : 'Phase delayed', message: `${phase.name} on ${project.name} is ${blocked ? 'blocked' : 'delayed'}.`, key: `phase:${phase.id}:${phase.health}:${detail.update_id ?? Date.now()}` }];
    }
    if (FINANCE_EVENTS.has(event)) {
        const approved = event === 'change_order_approved';
        return [{ ...base, type: event, entityType: 'change_order', entityId: String(detail.change_order_id ?? ''), finance: true, title: approved ? 'Change order approved' : 'Change order rejected', message: `Change order ${detail.ref ?? ''} on ${project.name} was ${approved ? 'approved' : 'rejected'}.`.replace('  ', ' '), key: `${event}:${detail.change_order_id}` }];
    }
    return [];
}

const dateText = (d) => (d ? String(d instanceof Date ? d.toISOString() : d).slice(0, 10) : '');

function describeStaff(event, detail, id) {
    const who = detail.requester_name ?? 'A staff member';
    const base = { entityId: String(id ?? ''), key: `${event}:${id}` };
    switch (event) {
        case 'leave_request_created': return [{ ...base, type: event, entityType: 'leave_request', roles: ['admin'], title: 'Leave request awaiting review', message: `${who} requested ${detail.days} day(s) of leave from ${dateText(detail.from_date)} to ${dateText(detail.to_date)}.` }];
        case 'leave_request_approved': return [{ ...base, type: event, entityType: 'leave_request', userId: detail.requester_id, title: 'Leave approved', message: `Your leave from ${dateText(detail.from_date)} to ${dateText(detail.to_date)} was approved.` }];
        case 'leave_request_rejected': return [{ ...base, type: event, entityType: 'leave_request', userId: detail.requester_id, title: 'Leave rejected', message: `Your leave from ${dateText(detail.from_date)} to ${dateText(detail.to_date)} was not approved.` }];
        case 'site_visit_request_created': return [{ ...base, type: event, entityType: 'site_visit_request', roles: ['admin'], title: 'Site-visit exception awaiting review', message: `${who} requested a site-visit exception for ${dateText(detail.visit_date)}.` }];
        case 'site_visit_request_approved': return [{ ...base, type: event, entityType: 'site_visit_request', userId: detail.requester_id, title: 'Site-visit exception approved', message: `Your site-visit exception for ${dateText(detail.visit_date)} was approved.` }];
        case 'site_visit_request_rejected': return [{ ...base, type: event, entityType: 'site_visit_request', userId: detail.requester_id, title: 'Site-visit exception rejected', message: `Your site-visit exception for ${dateText(detail.visit_date)} was not approved.` }];
        default: return [];
    }
}

/** Stores one notice for its recipients. A repeated event has the same dedupe key and adds nothing. */
async function deliver(db, type, { key, message, actorId = null, roles = [], people = [], entityType = null, entityId = null, projectId = null, link = null, sourceEventId = null, title }) {
    const def = NOTIFICATION_EVENTS[type];
    const ids = people.filter((x) => Number.isInteger(x));
    if (!def || (!roles.length && !ids.length)) return 0;
    const result = await db.query(
        `INSERT INTO notifications (recipient_user_id, event_type, module, permission, priority, entity_type, entity_id, project_id, link, title, message, actor_user_id, source_event_id, dedupe_key)
         SELECT u.id, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13 FROM users u
          WHERE u.deleted_at IS NULL AND u.status = 'active' AND u.id IS DISTINCT FROM $11 AND (u.role = ANY($14::text[]) OR u.id = ANY($15::int[])) AND ${worksOnBusinessData('u')}
         ON CONFLICT (recipient_user_id, dedupe_key) DO NOTHING`,
        [type, def.module, def.permission, def.priority, entityType, entityId === null ? null : String(entityId), projectId, link, (title ?? def.title).slice(0, 200), message.slice(0, 400), actorId, sourceEventId, key.slice(0, 160), roles, ids]);
    return result.rowCount;
}

/** Runs notification writes so that a failure in them can never break, or poison the transaction of, the business action. */
async function safely(db, label, work) {
    let savepoint = false;
    if (db !== pool) {
        try { await db.query('SAVEPOINT notify'); savepoint = true; } catch { /* not inside a transaction */ }
    }
    try {
        await work();
        if (savepoint) await db.query('RELEASE SAVEPOINT notify');
    } catch (error) {
        if (savepoint) await db.query('ROLLBACK TO SAVEPOINT notify').catch(() => {});
        console.error('[notifications] could not create', label, error.code ?? error.message);
    }
}

const one = async (db, sql, params) => (await db.query(sql, params)).rows[0] ?? null;
const projectOf = async (db, id) => (Number.isInteger(Number(id)) && id !== null && id !== undefined ? one(db, 'SELECT id, name, site_engineer_id FROM projects WHERE id = $1 AND deleted_at IS NULL', [Number(id)]) : null);
const int = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Events that arrive by name through authModel.recordAudit. */
async function fromEvent(db, { event, actorId, targetId, detail, sourceEventId }) {
    const send = (type, spec) => deliver(db, type, { actorId, sourceEventId, ...spec });
    const project = await projectOf(db, detail?.project_id);
    const inProject = project && { projectId: project.id, link: `/projects/${project.id}` };
    const once = sourceEventId ?? Date.now();
    switch (event) {
        case 'project_created':
        case 'project_updated': {
            if (!project?.site_engineer_id || (event === 'project_updated' && !(detail.fields ?? []).some((f) => /site_engineer/.test(f)))) return;
            await send('project_assigned', { ...inProject, entityType: 'project', entityId: project.id, people: [project.site_engineer_id], message: `You are the site engineer for ${project.name}.`, key: `assigned:${project.id}:${project.site_engineer_id}` });
            return;
        }
        case 'change_order_submitted':
            if (project) await send('change_order_approval_requested', { ...inProject, entityType: 'change_order', entityId: detail.change_order_id, roles: ['admin'], message: `Change order ${detail.ref ?? ''} on ${project.name} is waiting for approval.`, key: `co-submitted:${detail.change_order_id}:${once}` });
            return;
        case 'invoice_issued':
            if (project) await send('invoice_issued', { projectId: project.id, link: `/projects/${project.id}/finance`, entityType: 'invoice', entityId: detail.invoice_id, roles: ['admin', 'project_manager', 'accountant'], message: `Invoice ${detail.invoice_no ?? ''} was issued for ${project.name}.`, key: `invoice-issued:${detail.invoice_id}` });
            return;
        case 'client_receipt':
            if (project) await send('payment_received', { projectId: project.id, link: `/projects/${project.id}/finance`, entityType: 'receipt', entityId: detail.receipt_id, roles: ['admin', 'accountant'], message: `A payment was recorded for ${project.name}.`, key: `receipt:${detail.receipt_id}` });
            return;
        case 'inventory_receipt_posted':
            await send('goods_received', { entityType: 'goods_receipt', entityId: detail.receipt_id, link: '/inventory', roles: ['admin', 'procurement_officer'], message: 'Goods were received into stock.', key: `grn:${detail.receipt_id}` });
            return;
        case 'inventory_issue_requested':
            if (detail.status === 'pending_approval') await send('issue_approval_requested', { entityType: 'inventory_issue', entityId: detail.issue_id, link: '/inventory', roles: ['admin'], message: `A material issue${project ? ` for ${project.name}` : ''} is waiting for approval.`, key: `issue-requested:${detail.issue_id}` });
            return;
        case 'inventory_issue_posted':
        case 'inventory_issue_rejected': {
            const row = await one(db, 'SELECT issue_no, requested_by FROM inventory_issues WHERE id = $1', [int(detail.issue_id)]);
            const type = event === 'inventory_issue_posted' ? 'issue_approved' : 'issue_rejected';
            if (row) await send(type, { entityType: 'inventory_issue', entityId: detail.issue_id, link: '/inventory', people: [row.requested_by], message: `Material issue ${row.issue_no} was ${type === 'issue_approved' ? 'approved' : 'rejected'}.`, key: `${type}:${detail.issue_id}` });
            return;
        }
        case 'inventory_transfer_requested':
        case 'inventory_transfer_approved':
        case 'inventory_transfer_rejected': {
            const row = await one(db, 'SELECT transfer_no, requested_by, status FROM inventory_transfers WHERE id = $1', [int(detail.transfer_id)]);
            if (!row) return;
            const base = { entityType: 'inventory_transfer', entityId: detail.transfer_id, link: '/inventory' };
            if (event === 'inventory_transfer_requested') {
                if (/pending|requested/.test(row.status)) await send('transfer_approval_requested', { ...base, roles: ['admin'], message: `Stock transfer ${row.transfer_no} is waiting for approval.`, key: `transfer-requested:${detail.transfer_id}` });
                return;
            }
            const type = event === 'inventory_transfer_approved' ? 'transfer_approved' : 'transfer_rejected';
            await send(type, { ...base, people: [row.requested_by], message: `Stock transfer ${row.transfer_no} was ${type === 'transfer_approved' ? 'approved' : 'rejected'}.`, key: `${type}:${detail.transfer_id}` });
            return;
        }
        case 'asset_deployed': {
            const row = await one(db, 'SELECT d.responsible_user_id, a.name FROM asset_deployments d JOIN assets a ON a.id = d.asset_id WHERE d.id = $1', [int(detail.deployment_id)]);
            if (row?.responsible_user_id) await send('asset_assigned', { entityType: 'asset', entityId: detail.asset_id, projectId: null, link: '/assets', people: [row.responsible_user_id], message: `${row.name} was deployed${project ? ` to ${project.name}` : ''} under your responsibility.`, key: `asset-assigned:${detail.deployment_id}` });
            return;
        }
        case 'asset_usage_submitted':
            await send('asset_usage_submitted', { entityType: 'asset_usage', entityId: detail.usage_id, link: '/assets', roles: ['admin', 'project_manager'], message: `Equipment usage${project ? ` on ${project.name}` : ''} is waiting for approval.`, key: `usage:${detail.usage_id}` });
            return;
        case 'staff_attendance_corrected':
            await send('attendance_corrected', { entityType: 'attendance', entityId: targetId, link: '/my-attendance', people: [int(targetId)], message: `Your attendance for ${dateText(detail.work_date)} was corrected by an administrator.`, key: `corrected:${targetId}:${once}` });
            return;
        case 'role_changed':
            await send('role_changed', { entityType: 'user', entityId: targetId, people: [int(targetId)], message: 'An administrator changed your role. Your menus and access follow the new role.', key: `role:${targetId}:${once}` });
            return;
        case 'user_access_changed':
            await send('access_changed', { entityType: 'user', entityId: targetId, people: [int(targetId)], message: 'An administrator changed what your account can do.', key: `access:${targetId}:${once}` });
            return;
        case 'role_access_changed':
            await send('access_changed', { entityType: 'role', entityId: detail.role, roles: [detail.role], message: 'An administrator changed what your role can do.', key: `access-role:${once}` });
            return;
        default:
    }
}

const LEAVE_LINK = (event) => (event.endsWith('_created') ? '/staff-attendance' : '/my-attendance');

export async function notifyFromAudit(db, { event, actorId = null, targetId = null, detail = {}, sourceEventId = null }) {
    await safely(db, event, async () => {
        for (const m of describeStaff(event, detail, detail?.id ?? targetId)) {
            await deliver(db, m.type, { key: m.key, message: m.message, title: m.title, actorId, sourceEventId, entityType: m.entityType, entityId: m.entityId, link: LEAVE_LINK(event), roles: m.roles ?? [], people: m.userId ? [m.userId] : [] });
        }
        for (const m of await describe(db, event, detail)) {
            const roles = m.finance ? ['admin', 'project_manager', 'accountant'] : ['admin', 'project_manager'];
            await deliver(db, m.type, { key: m.key, message: m.message, title: m.title, actorId, sourceEventId, entityType: m.entityType, entityId: m.entityId, projectId: m.projectId, link: `/projects/${m.projectId}`,
                roles, people: m.finance ? [] : [m.engineerId] });
        }
        await fromEvent(db, { event, actorId, targetId, detail: detail ?? {}, sourceEventId });
    });
}

/** Events that services record directly on the audit trail (estimates, procurement) and lead timeline entries. */
export async function notifyFromRecord(db, { module, action, entityType, entityId, actorId, auditId }) {
    const id = int(entityId);
    if (!Number.isInteger(id)) return;
    await safely(db, `${module}.${action}`, async () => {
        const send = (type, spec) => deliver(db, type, { actorId, sourceEventId: auditId, entityType, entityId: id, ...spec });
        if (entityType === 'estimate' && ['submitted', 'approved', 'rejected', 'revision_requested', 'converted'].includes(action)) {
            const e = await one(db, 'SELECT estimate_no, project_name, created_by FROM estimates WHERE id = $1', [id]);
            if (!e) return;
            const link = `/estimates/${id}/boq`;
            const what = `Estimate ${e.estimate_no} (${e.project_name})`;
            if (action === 'submitted') await send('estimate_submitted', { link, roles: ['admin'], message: `${what} is waiting for approval.`, key: `estimate-submitted:${auditId}` });
            else await send(`estimate_${action}`, { link, people: [e.created_by], message: `${what}: ${action.replace('_', ' ')}.`, key: `estimate-${action}:${auditId}` });
        } else if (entityType === 'quotation' && ['submitted', 'approved', 'rejected'].includes(action)) {
            const q = await one(db, 'SELECT quote_no, project_id, created_by FROM quotations WHERE id = $1', [id]);
            if (!q) return;
            const base = { projectId: q.project_id, link: `/projects/${q.project_id}/procurement`, key: `quotation-${action}:${auditId}` };
            if (action === 'submitted') await send('quotation_submitted', { ...base, roles: ['admin'], message: `Quotation ${q.quote_no} is waiting for approval.` });
            else await send(`quotation_${action}`, { ...base, people: [q.created_by], message: `Quotation ${q.quote_no} was ${action}.` });
        } else if (entityType === 'purchase_order' && action === 'issued') {
            const o = await one(db, 'SELECT po_no, project_id FROM purchase_orders WHERE id = $1', [id]);
            if (o) await send('purchase_order_issued', { projectId: o.project_id, link: `/projects/${o.project_id}/procurement`, roles: ['admin', 'procurement_officer'], message: `Purchase order ${o.po_no} was issued.`, key: `po-issued:${id}` });
        } else if (module === 'leads' && entityType === 'lead' && ['created', 'owner_changed', 'converted'].includes(action)) {
            const l = await one(db, 'SELECT name, owner_id, source, created_by FROM leads WHERE id = $1 AND deleted_at IS NULL', [id]);
            if (!l) return;
            const link = `/leads/${id}`;
            if (action === 'created' && !actorId) await send('web_enquiry_received', { link, roles: ['admin', 'project_manager'], message: `${l.name} sent an enquiry through the website.`, key: `enquiry:${id}` });
            else if (action === 'converted') await send('lead_converted', { link, people: [l.owner_id], message: `Lead ${l.name} was converted to a client.`, key: `lead-converted:${id}` });
            else if (l.owner_id) await send('lead_assigned', { link, people: [l.owner_id], message: `You are the owner of lead ${l.name}.`, key: `lead-owner:${id}:${l.owner_id}:${auditId}` });
        }
    });
}

/**
 * Time-based reminders. Safe to run repeatedly and from several instances: each reminder's key is the record and its due date,
 * so it is delivered once; a resolved, moved or deleted record simply stops matching.
 */
export async function sweepReminders(db = pool) {
    const tz = env.businessTimeZone;
    let created = 0;
    const due = (await db.query(`SELECT id, name, owner_id, (next_follow_up_at AT TIME ZONE $1)::date::text AS day FROM leads
        WHERE deleted_at IS NULL AND converted_at IS NULL AND lost_at IS NULL AND owner_id IS NOT NULL AND next_follow_up_at <= now() AND next_follow_up_at > now() - interval '30 days' LIMIT 500`, [tz])).rows;
    for (const l of due) created += await deliver(db, 'lead_follow_up_due', { key: `follow-up:${l.id}:${l.day}`, entityType: 'lead', entityId: l.id, link: `/leads/${l.id}`, people: [l.owner_id], message: `Follow-up with ${l.name} is due.` });
    const overdue = (await db.query(`SELECT i.id, i.invoice_no, i.project_id, p.name, i.due_date::text AS day FROM invoices i JOIN projects p ON p.id = i.project_id AND p.deleted_at IS NULL
        WHERE i.status = 'issued' AND i.due_date < (now() AT TIME ZONE $1)::date
          AND i.gross_amount > COALESCE((SELECT SUM(a.amount) FROM receipt_allocations a WHERE a.invoice_id = i.id), 0) LIMIT 500`, [tz])).rows;
    for (const i of overdue) created += await deliver(db, 'invoice_overdue', { key: `overdue:${i.id}:${i.day}`, entityType: 'invoice', entityId: i.id, projectId: i.project_id, link: `/projects/${i.project_id}/finance`, roles: ['admin', 'accountant'], message: `Invoice ${i.invoice_no} for ${i.name} is past its due date.` });
    const service = (await db.query(`SELECT m.id, a.name, m.maintenance_date::text AS day FROM asset_maintenance m JOIN assets a ON a.id = m.asset_id
        WHERE m.status = 'scheduled' AND m.maintenance_date <= (now() AT TIME ZONE $1)::date LIMIT 500`, [tz])).rows;
    for (const m of service) created += await deliver(db, 'maintenance_due', { key: `maintenance:${m.id}:${m.day}`, entityType: 'asset_maintenance', entityId: m.id, link: '/assets', roles: ['admin', 'procurement_officer'], message: `Maintenance for ${m.name} was scheduled for ${m.day}.` });
    const low = (await db.query(`SELECT s.material_id, s.location_id, m.name, l.name AS location, COALESCE(s.last_movement_at::date::text, '') AS day
        FROM stock_levels s JOIN materials m ON m.id = s.material_id JOIN inventory_locations l ON l.id = s.location_id
        WHERE m.reorder_level IS NOT NULL AND (s.on_hand - s.reserved) <= m.reorder_level LIMIT 500`)).rows;
    for (const s of low) created += await deliver(db, 'low_stock', { key: `low-stock:${s.material_id}:${s.location_id}:${s.day}`, entityType: 'material', entityId: s.material_id, link: '/inventory', roles: ['admin', 'procurement_officer'], message: `${s.name} is at or below its reorder level at ${s.location}.` });
    return created;
}

// ---- reading -----------------------------------------------------------------------------------------------------------

/** Permissions whose notices this person may not see now (their role never had it, or an administrator removed it). */
function hiddenPermissions(user) {
    const hidden = PERMISSIONS.filter((p) => !p.roles.includes(user.role) || isRefused(user.refused, p.key)).map((p) => p.key);
    if (user.role !== 'admin') hidden.push('admin');
    return hidden;
}

/** Visibility is re-checked on every read: permissions, engineer project scope, and records that have since been removed. */
function visibility(user, params) {
    params.push(user.id);
    let sql = `n.recipient_user_id = $${params.length} AND (n.project_id IS NULL OR p.deleted_at IS NULL)`;
    params.push(hiddenPermissions(user));
    sql += ` AND (n.permission IS NULL OR NOT (n.permission = ANY($${params.length}::text[])))`;
    if (user.role === 'site_engineer') { params.push(user.id); sql += ` AND (n.project_id IS NULL OR p.site_engineer_id = $${params.length})`; }
    if (!canViewFinance(user)) sql += ` AND n.event_type NOT IN ('change_order_approved', 'change_order_rejected', 'invoice_issued', 'payment_received', 'invoice_overdue')`;
    sql += ` AND (n.entity_type IS DISTINCT FROM 'lead' OR EXISTS (SELECT 1 FROM leads l WHERE l.id::text = n.entity_id AND l.deleted_at IS NULL))`;
    return sql;
}

const FROM = 'FROM notifications n LEFT JOIN projects p ON p.id = n.project_id';
const escapeLike = (text) => text.replace(/[\\%_]/g, '\\$&');

export async function list(user, { unread, status, module, type, search, page = 1, limit = 20 } = {}) {
    const params = [];
    const where = visibility(user, params);
    const counted = [...params];
    const filters = [status === 'archived' ? 'n.archived_at IS NOT NULL' : 'n.archived_at IS NULL'];
    if (unread === 'true' || unread === true || status === 'unread') filters.push('n.read_at IS NULL');
    if (status === 'read') filters.push('n.read_at IS NOT NULL');
    if (status && !['all', 'unread', 'read', 'archived'].includes(status)) throw new HttpError(400, 'Status must be all, unread, read or archived');
    if (module) { params.push(module); filters.push(`n.module = $${params.length}`); }
    if (type) { params.push(type); filters.push(`n.event_type = $${params.length}`); }
    if (search) { params.push(`%${escapeLike(search.slice(0, 80))}%`); filters.push(`(n.title ILIKE $${params.length} OR n.message ILIKE $${params.length})`); }
    const filterSql = filters.map((f) => ` AND ${f}`).join('');
    const size = Math.min(50, Math.max(1, Math.floor(Number(limit)) || 20));
    const pageNo = Math.max(1, Math.floor(Number(page)) || 1);
    const unreadCount = await unreadOf(where, counted);
    const total = (await pool.query(`SELECT COUNT(*)::int AS n ${FROM} WHERE ${where}${filterSql}`, params)).rows[0].n;
    const rows = (await pool.query(
        `SELECT n.id, n.event_type, n.module, n.priority, n.entity_type, n.entity_id, n.project_id, p.name AS project_name, n.link, n.title, n.message, n.created_at, n.read_at, n.archived_at
         ${FROM} WHERE ${where}${filterSql} ORDER BY n.created_at DESC, n.id DESC LIMIT ${size} OFFSET ${(pageNo - 1) * size}`, params)).rows;
    const present = [...new Set((await pool.query(`SELECT DISTINCT n.module, n.event_type ${FROM} WHERE ${where} AND n.module IS NOT NULL`, counted)).rows.map((r) => `${r.module}|${r.event_type}`))];
    return {
        notifications: rows.map((r) => ({ ...r, is_read: Boolean(r.read_at), link: r.link ?? (r.project_id ? `/projects/${r.project_id}` : null) })),
        unread: unreadCount, total, page: pageNo, limit: size, has_more: pageNo * size < total,
        filters: { modules: [...new Set(present.map((x) => x.split('|')[0]))].sort(), types: present.map((x) => x.split('|')[1]).sort().map((t) => ({ value: t, label: NOTIFICATION_EVENTS[t]?.title ?? t })) },
    };
}

const unreadOf = async (where, params) => (await pool.query(`SELECT COUNT(*)::int AS n ${FROM} WHERE ${where} AND n.read_at IS NULL AND n.archived_at IS NULL`, params)).rows[0].n;

export async function unreadCount(user) {
    const params = [];
    const where = visibility(user, params);
    return { unread: await unreadOf(where, params) };
}

async function mark(user, id, assignment) {
    const params = [];
    const where = visibility(user, params);
    params.push(id);
    const { rows } = await pool.query(`UPDATE notifications SET ${assignment} WHERE id = (SELECT n.id ${FROM} WHERE ${where} AND n.id = $${params.length}) RETURNING id`, params);
    if (!rows[0]) throw new HttpError(404, 'Notification not found');
}
export async function markRead(user, id) {
    await mark(user, id, 'read_at = COALESCE(read_at, clock_timestamp())');
    return { read: true };
}
export async function archive(user, id) {
    await mark(user, id, 'archived_at = COALESCE(archived_at, clock_timestamp()), read_at = COALESCE(read_at, clock_timestamp())');
    return { archived: true };
}

export async function markAllRead(user) {
    const params = [];
    const where = visibility(user, params);
    const { rowCount } = await pool.query(`UPDATE notifications SET read_at = clock_timestamp() WHERE id IN (SELECT n.id ${FROM} WHERE ${where} AND n.read_at IS NULL)`, params);
    return { updated: rowCount };
}
