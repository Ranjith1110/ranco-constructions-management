import * as audit from '../services/auditService.js';
import { buildXlsx } from '../utils/simpleXlsx.js';
import { handler } from '../utils/controllerHelpers.js';
import { HttpError } from '../utils/httpError.js';

// Read-only access to the audit trail plus the auditor export. There is deliberately no create, update or delete handler:
// events are written only by the server when a business action succeeds.

export const list = handler(async (req, res) => res.json(await audit.list(audit.parseFilters(req.query), audit.parsePaging(req.query))));

export const filters = handler(async (req, res) => res.json(await audit.filterOptions()));

export const one = handler(async (req, res) => res.json({ event: await audit.getOne(Number(req.params.id)) }));

export const history = handler(async (req, res) => res.json(await audit.recordHistory(req.params.entityType, req.params.entityId, audit.parsePaging(req.query))));

const DATE = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'medium', timeZone: process.env.BUSINESS_TIME_ZONE || 'Asia/Kolkata' });

export const exportXlsx = handler(async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw new HttpError(400, 'Request body must be a JSON object');
    const body = req.body;
    // The same validation as the list, so the export always matches the filters on screen.
    const filters = audit.parseFilters({ search: body.search, user_id: body.user_id, role: body.role, action: body.action, entity_type: body.entity_type, module: body.module, project_id: body.project_id, from: body.from, to: body.to });
    const { rows, truncated } = await audit.exportRows(filters);
    const head = ['Event ID', 'Time', 'User', 'Role', 'Source', 'Module', 'Action', 'Record type', 'Record', 'Project', 'Summary', 'Field changed', 'Before', 'After'].map((v) => ({ v, style: 'head' }));
    const data = [];
    for (const e of rows) {
        const base = [e.id, DATE.format(new Date(e.created_at)), e.actor_name ?? (e.source === 'system' ? 'System' : ''), e.actor_role ?? '', e.source, e.module_label, e.action_label, e.entity_label_type, e.entity_label ?? '', e.project_name ?? '', e.summary];
        if (!e.changes.length) data.push([...base, '', '', '']);
        else e.changes.forEach((c, i) => data.push([...(i === 0 ? base : [e.id, '', '', '', '', '', '', '', '', '', '']), c.label, c.previous ?? '', c.updated ?? '']));
    }
    const notes = [['Filters applied'], ...Object.entries(filters).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => [k, String(v)]), ['Events exported', rows.length], ['Truncated at limit', truncated ? `Yes (first ${audit.EXPORT_LIMIT} events only)` : 'No']];
    const buffer = buildXlsx([{ name: 'Audit trail', rows: [head, ...data] }, { name: 'Export details', rows: notes }]);
    // The export is itself an audited action.
    await audit.record(null, { actor: req.user, module: 'audit', action: 'exported', entityType: 'audit_export', entityLabel: 'Audit trail export', summary: `Exported ${rows.length} audit event${rows.length === 1 ? '' : 's'}`, metadata: { count: rows.length, truncated, filters }, ip: req.ip });
    const stamp = new Date().toISOString().slice(0, 10);
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="audit-trail-${stamp}.xlsx"`, 'X-Content-Type-Options': 'nosniff', 'X-Export-Truncated': String(truncated) });
    res.send(buffer);
});
