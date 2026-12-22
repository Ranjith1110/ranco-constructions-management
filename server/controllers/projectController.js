import * as projectService from '../services/projectService.js';
import * as trackingService from '../services/projectTrackingService.js';
import { PROJECT_SORTS } from '../models/projectModel.js';
import { HttpError } from '../utils/httpError.js';
import { DOCUMENT_CATEGORIES, PROJECT_STATUSES } from '../utils/projectConstants.js';

const handler = (work) => (req, res, next) => work(req, res).catch(next);
const ip = (req) => req.ip;
const num = (value) => Number(value);

const queryText = (value, label, max = 100) => {
    if (value === undefined || value === '') return undefined;
    if (typeof value !== 'string') throw new HttpError(400, `${label} is not valid`);
    const text = value.trim();
    if (text.length > max) throw new HttpError(400, `${label} is too long`);
    return text || undefined;
};
const queryId = (value, label) => {
    const text = queryText(value, label, 12);
    if (text === undefined) return undefined;
    if (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > 2147483647) throw new HttpError(400, `${label} is not valid`);
    return Number(text);
};
const queryInt = (value, label, { min, max, fallback }) => {
    const text = queryText(value, label, 12);
    if (text === undefined) return fallback;
    if (!/^\d+$/.test(text) || Number(text) < min || Number(text) > max) throw new HttpError(400, `${label} must be a whole number from ${min} to ${max}`);
    return Number(text);
};
const paging = (query, fallbackLimit = 25) => ({ page: queryInt(query.page, 'Page', { min: 1, max: 100000, fallback: 1 }), limit: queryInt(query.limit, 'Limit', { min: 1, max: 200, fallback: fallbackLimit }) });

// ---- projects ------------------------------------------------------------------------------------------------------

export const getOptions = handler(async (req, res) => res.json(await projectService.options()));
export const getStatistics = handler(async (req, res) => res.json({ statistics: await projectService.statistics(req.user) }));

export const getProjects = handler(async (req, res) => {
    const status = queryText(req.query.status, 'Status');
    if (status && !PROJECT_STATUSES.includes(status)) throw new HttpError(400, 'Status filter is not valid');
    const issues = queryText(req.query.issues, 'Issues');
    if (issues !== undefined && issues !== 'true') throw new HttpError(400, 'Issues filter is not valid');
    const filters = {
        search: queryText(req.query.search, 'Search'),
        clientId: queryId(req.query.client_id, 'Client'),
        engineerId: queryId(req.query.engineer_id, 'Site engineer'),
        status,
        issues: issues === 'true',
        deleted: queryText(req.query.deleted, 'Deleted') === 'true',
    };
    const sort = queryText(req.query.sort, 'Sort') ?? 'created_at';
    if (!Object.hasOwn(PROJECT_SORTS, sort)) throw new HttpError(400, `Sort must be one of: ${Object.keys(PROJECT_SORTS).join(', ')}`);
    const order = (queryText(req.query.order, 'Order') ?? 'desc').toLowerCase();
    if (order !== 'asc' && order !== 'desc') throw new HttpError(400, 'Order must be asc or desc');
    const { page, limit } = paging(req.query);
    const { projects, total } = await projectService.list(req.user, filters, { page, limit, sort, order });
    res.json({ projects, total, page, limit });
});

export const getProjectById = handler(async (req, res) => res.json(await projectService.get(req.user, num(req.params.id))));

export const createProject = handler(async (req, res) => {
    const { project, created } = await projectService.create(req.user, req.body, req.get('Idempotency-Key') ?? undefined, ip(req));
    res.status(created ? 201 : 200).json({ project });
});

export const updateProject = handler(async (req, res) => res.json(await projectService.update(req.user, num(req.params.id), req.body, ip(req))));

export const restoreProject = handler(async (req, res) => res.json(await projectService.restore(req.user, num(req.params.id), ip(req))));

export const deleteProject = handler(async (req, res) => {
    await projectService.remove(req.user, num(req.params.id), ip(req));
    res.json({ message: 'Project deleted' });
});

// ---- phases --------------------------------------------------------------------------------------------------------

export const getPhases = handler(async (req, res) => res.json({ phases: await projectService.listPhases(req.user, num(req.params.id)) }));
export const createPhase = handler(async (req, res) => res.status(201).json(await projectService.createPhase(req.user, num(req.params.id), req.body, ip(req))));
export const updatePhase = handler(async (req, res) => res.json(await projectService.updatePhase(req.user, num(req.params.id), num(req.params.phaseId), req.body, ip(req))));
export const deletePhase = handler(async (req, res) => res.json(await projectService.removePhase(req.user, num(req.params.id), num(req.params.phaseId), ip(req))));

// ---- tracking ------------------------------------------------------------------------------------------------------

export const getTracking = handler(async (req, res) => {
    const { page, limit } = paging(req.query, 20);
    const result = await trackingService.list(req.user, num(req.params.id), { phaseId: queryId(req.query.phase_id, 'Phase'), page, limit });
    res.json({ ...result, page, limit });
});

export const createTracking = handler(async (req, res) => {
    const result = await trackingService.create(req.user, num(req.params.id), req.body, req.files, req.get('Idempotency-Key') ?? undefined, ip(req));
    res.status(result.created ? 201 : 200).json(result);
});
export const updateTracking = handler(async (req, res) => res.json(await trackingService.update(req.user, num(req.params.id), num(req.params.updateId), req.body, ip(req))));
export const deleteTracking = handler(async (req, res) => res.json(await trackingService.remove(req.user, num(req.params.id), num(req.params.updateId), ip(req))));
export const addTrackingPhotos = handler(async (req, res) => res.status(201).json({ update: await trackingService.addPhotos(req.user, num(req.params.id), num(req.params.updateId), req.files, ip(req)) }));
export const deleteTrackingPhoto = handler(async (req, res) => res.json({ update: await trackingService.removePhoto(req.user, num(req.params.id), num(req.params.updateId), num(req.params.photoId), ip(req)) }));

// ---- files ---------------------------------------------------------------------------------------------------------

/** Streams a stored file. Inline preview only for images/PDF and only when requested; everything else is a download. */
function sendFile(res, file, { download }) {
    const inline = file.inline && !download;
    const encoded = encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Length', file.size);
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="download"; filename*=UTF-8''${encoded}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    file.stream.on('error', () => res.destroy());
    file.stream.pipe(res);
}

export const getTrackingPhoto = handler(async (req, res) => sendFile(res, await trackingService.photoFile(req.user, num(req.params.id), num(req.params.updateId), num(req.params.photoId)), { download: req.query.download === '1' }));

export const getDocuments = handler(async (req, res) => {
    const category = queryText(req.query.category, 'Category');
    if (category && !DOCUMENT_CATEGORIES.includes(category)) throw new HttpError(400, 'Category filter is not valid');
    res.json({ documents: await trackingService.listDocuments(req.user, num(req.params.id), { search: queryText(req.query.search, 'Search'), category }) });
});
export const uploadDocument = handler(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Choose a file to upload');
    const result = await trackingService.uploadDocument(req.user, num(req.params.id), req.body, req.file, req.get('Idempotency-Key') ?? undefined, ip(req));
    res.status(result.created ? 201 : 200).json({ document: result.document });
});
export const getDocumentFile = handler(async (req, res) => sendFile(res, await trackingService.documentFile(req.user, num(req.params.id), num(req.params.documentId)), { download: req.query.download === '1' }));
export const deleteDocument = handler(async (req, res) => {
    await trackingService.removeDocument(req.user, num(req.params.id), num(req.params.documentId), ip(req));
    res.json({ message: 'Document deleted' });
});
