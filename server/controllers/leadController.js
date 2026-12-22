import * as authModel from '../models/authModel.js';
import * as leadService from '../services/leadService.js';
import * as transfer from '../services/leadTransferService.js';
import * as enquirySettings from '../services/enquirySettingsService.js';
import { SORT_KEYS } from '../models/leadModel.js';
import { HttpError } from '../utils/httpError.js';
import { ACTIVE_STAGES, LEAD_PRIORITIES, LEAD_SOURCES, STAGE_ORDER } from '../utils/leadConstants.js';

const handler = (work) => (req, res, next) => work(req, res).catch(next);

// Query parameters can arrive as arrays or objects (?a[]=1); only plain strings are accepted.
const queryText = (value, label, max = 100) => {
    if (value === undefined || value === '') return undefined;
    if (typeof value !== 'string') throw new HttpError(400, `${label} is not valid`);
    const text = value.trim();
    if (text.length > max) throw new HttpError(400, `${label} is too long`);
    return text || undefined;
};
const queryInt = (value, label, { min, max, fallback }) => {
    const text = queryText(value, label, 12);
    if (text === undefined) return fallback;
    const number = Number(text);
    if (!/^\d+$/.test(text) || number < min || number > max) throw new HttpError(400, `${label} must be a whole number from ${min} to ${max}`);
    return number;
};
const oneOf = (value, label, options) => {
    const text = queryText(value, label);
    if (text === undefined) return undefined;
    const match = options.find((option) => option.toLowerCase() === text.toLowerCase());
    if (!match) throw new HttpError(400, `${label} is not valid`);
    return match;
};

export function parseListQuery(query) {
    const stageText = queryText(query.stage, 'Stage', 200);
    const stages = stageText ? stageText.split(',').map((s) => s.trim().toLowerCase()) : undefined;
    if (stages?.some((stage) => !STAGE_ORDER.includes(stage))) throw new HttpError(400, 'Stage filter is not valid');
    const owner = queryText(query.owner, 'Owner', 12);
    if (owner !== undefined && owner !== 'unassigned' && !/^\d{1,10}$/.test(owner)) throw new HttpError(400, 'Owner filter is not valid');
    const sort = queryText(query.sort, 'Sort') ?? 'created_at';
    if (!SORT_KEYS.includes(sort)) throw new HttpError(400, `Sort must be one of: ${SORT_KEYS.join(', ')}`);
    const order = (queryText(query.order, 'Order') ?? 'desc').toLowerCase();
    if (order !== 'asc' && order !== 'desc') throw new HttpError(400, 'Order must be asc or desc');

    return {
        filters: {
            search: queryText(query.search, 'Search', 100),
            source: oneOf(query.source, 'Source', LEAD_SOURCES),
            priority: oneOf(query.priority, 'Priority', LEAD_PRIORITIES),
            projectType: queryText(query.project_type, 'Project type', 100),
            stages,
            owner: owner === undefined || owner === 'unassigned' ? owner : Number(owner),
            followUp: oneOf(query.follow_up, 'Follow-up', ['none', 'overdue', 'due_today', 'upcoming']),
        },
        paging: {
            page: queryInt(query.page, 'Page', { min: 1, max: 100000, fallback: 1 }),
            limit: queryInt(query.limit, 'Limit', { min: 1, max: 500, fallback: 25 }),
            sort,
            order,
        },
    };
}

export const getOptions = handler(async (req, res) => res.json(await leadService.getOptions()));
export const getStatistics = handler(async (req, res) => res.json({ statistics: await leadService.getStatistics(), open_stages: ACTIVE_STAGES }));

export const getLeads = handler(async (req, res) => {
    const { filters, paging } = parseListQuery(req.query);
    res.json(await leadService.listLeads(filters, paging));
});

export const getLeadById = handler(async (req, res) => res.json(await leadService.getLeadWithActivities(Number(req.params.id))));

export const createLead = handler(async (req, res) => {
    const key = req.get('Idempotency-Key') ?? undefined;
    const result = await leadService.createLead(req.body, req.user, { requestId: key });
    res.status(result.created ? 201 : 200).json({ lead: result.lead, possible_duplicates: result.possible_duplicates });
});

export const updateLead = handler(async (req, res) => res.json(await leadService.updateLead(Number(req.params.id), req.body, req.user)));
export const updateLeadStage = handler(async (req, res) => res.json(await leadService.changeStage(Number(req.params.id), req.body, req.user)));
export const reopenLead = handler(async (req, res) => res.json(await leadService.reopenLead(Number(req.params.id), req.body, req.user)));
export const convertLead = handler(async (req, res) => res.json(await leadService.convertLead(Number(req.params.id), req.body, req.user)));

export const getLeadActivities = handler(async (req, res) => {
    const before = queryInt(req.query.before, 'Cursor', { min: 1, max: 2147483647, fallback: undefined });
    const limit = queryInt(req.query.limit, 'Limit', { min: 1, max: 100, fallback: 30 });
    res.json(await leadService.getActivities(Number(req.params.id), { limit, before }));
});

export const addLeadActivity = handler(async (req, res) => {
    const result = await leadService.logActivity(Number(req.params.id), req.body, req.user);
    res.status(201).json(result);
});

export const setLeadFollowUp = handler(async (req, res) => res.json(await leadService.setFollowUp(Number(req.params.id), req.body, req.user)));
export const clearLeadFollowUp = handler(async (req, res) => res.json(await leadService.clearFollowUp(Number(req.params.id), req.user)));

export const deleteLead = handler(async (req, res) => {
    await leadService.archiveLead(Number(req.params.id), req.user);
    res.json({ message: 'Lead deleted successfully' });
});

/* ---- CSV import / export (Vasantha's own implementation) and web enquiry form settings ---- */

const csvFromUpload = (req) => {
    if (!req.file) throw new HttpError(400, 'Choose a CSV file to import');
    if (!/\.csv$/i.test(req.file.originalname ?? '')) throw new HttpError(400, 'Only .csv files can be imported');
    if (req.file.size > transfer.MAX_IMPORT_BYTES) throw new HttpError(413, 'The CSV is larger than 5 MB');
    return req.file.buffer.toString('utf8');
};
const attachment = (res, name, csv) => {
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'X-Content-Type-Options': 'nosniff' });
    res.send(csv);
};

export const getImportTemplate = handler(async (req, res) => attachment(res, 'lead-import-template.csv', transfer.importTemplate()));
export const importLeads = handler(async (req, res) => {
    const text = csvFromUpload(req);
    const commit = req.body?.commit === 'true';
    res.status(commit ? 201 : 200).json(commit ? await transfer.commit(text, req.user) : await transfer.preview(text));
});
export const exportLeads = handler(async (req, res) => {
    const { filters, paging } = parseListQuery(req.query);
    const { csv, count, truncated } = await transfer.exportCsv(filters, paging);
    await authModel.recordAudit(null, { event: 'lead_export', actorId: req.user.id, detail: { count } });
    res.set({ 'X-Export-Count': String(count), 'X-Export-Truncated': String(truncated) });
    attachment(res, `leads-${new Date().toISOString().slice(0, 10)}.csv`, csv);
});

export const getEnquirySettings = handler(async (req, res) => res.json({ settings: await enquirySettings.getSettings() }));
export const updateEnquirySettings = handler(async (req, res) => res.json({ settings: await enquirySettings.updateSettings(req.user, req.body) }));
export const regenerateEnquiryLink = handler(async (req, res) => res.json({ settings: await enquirySettings.regenerateLink(req.user) }));
