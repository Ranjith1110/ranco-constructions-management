import * as service from '../services/clientOverviewService.js';
import { DOCUMENT_CATEGORIES } from '../utils/projectConstants.js';
import { HttpError } from '../utils/httpError.js';
import { handler, ip, num, queryId, queryText, sendFile } from '../utils/controllerHelpers.js';

export const projects = handler(async (req, res) => res.json(await service.listProjects(req.user, num(req.params.id))));
export const invoices = handler(async (req, res) => res.json(await service.listInvoices(req.user, num(req.params.id))));
export const documents = handler(async (req, res) => {
    const category = queryText(req.query.category, 'Category');
    if (category && !DOCUMENT_CATEGORIES.includes(category)) throw new HttpError(400, 'Category is not valid');
    res.json(await service.listDocuments(req.user, num(req.params.id), { search: queryText(req.query.search, 'Search'), category, projectId: queryId(req.query.project_id, 'Project') }));
});
export const upload = handler(async (req, res) => {
    const result = await service.uploadDocument(req.user, num(req.params.id), req.body, req.file, req.get('Idempotency-Key') ?? undefined, ip(req));
    res.status(result.created ? 201 : 200).json({ document: result.document });
});
export const file = handler(async (req, res) => sendFile(res, await service.documentFile(req.user, num(req.params.id), num(req.params.docId)), { download: req.query.download === '1' }));
export const remove = handler(async (req, res) => {
    await service.removeDocument(req.user, num(req.params.id), num(req.params.docId), ip(req));
    res.json({ message: 'Document deleted' });
});
