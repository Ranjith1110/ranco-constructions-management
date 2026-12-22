import * as est from '../services/estimateService.js';
import * as boq from '../services/boqService.js';
import * as tpl from '../services/boqTemplateService.js';
import * as tracker from '../services/boqTrackerService.js';
import { HttpError } from '../utils/httpError.js';
import { handler, ip, num, queryText, sendBuffer, sendFile } from '../utils/controllerHelpers.js';

const key = (req) => req.get('Idempotency-Key') ?? undefined;
const id = (req) => num(req.params.id);
const q = (req, k) => queryText(req.query[k], k);

export const options = handler(async (req, res) => res.json(await est.options(req.user)));
export const listCategories = handler(async (req, res) => res.json(await est.listCategories(req.user, { all: req.query.all === '1' })));
export const createCategory = handler(async (req, res) => res.status(201).json(await est.createCategory(req.user, req.body, ip(req))));
export const updateCategory = handler(async (req, res) => res.json(await est.updateCategory(req.user, num(req.params.categoryId), req.body, ip(req))));
export const removeCategory = handler(async (req, res) => res.json(await est.removeCategory(req.user, num(req.params.categoryId), ip(req))));

export const list = handler(async (req, res) => res.json(await est.list(req.user, {
    search: q(req, 'search'), client_id: q(req, 'client_id'), project_id: q(req, 'project_id'), category_id: q(req, 'category_id'), status: q(req, 'status'), from: q(req, 'from'), to: q(req, 'to'),
    sort: q(req, 'sort'), dir: q(req, 'dir'), archived: req.query.archived === '1',
}, { page: q(req, 'page'), limit: q(req, 'limit') })));
export const create = handler(async (req, res) => { const r = await est.create(req.user, req.body, key(req), ip(req)); res.status(r.created ? 201 : 200).json(r); });
export const getOne = handler(async (req, res) => res.json(await est.getOne(req.user, id(req))));
export const update = handler(async (req, res) => res.json(await est.update(req.user, id(req), req.body, ip(req))));
export const remove = handler(async (req, res) => res.json(await est.remove(req.user, id(req), ip(req))));
export const archive = (restore) => handler(async (req, res) => res.json(await est.archive(req.user, id(req), restore, ip(req))));
export const action = handler(async (req, res) => res.json(await est.transition(req.user, id(req), req.params.action, req.body, ip(req))));
export const convert = handler(async (req, res) => { const r = await est.convert(req.user, id(req), req.body, key(req), ip(req)); res.status(r.created ? 201 : 200).json(r); });
export const document = handler(async (req, res) => res.json(await est.quotationDocument(req.user, id(req))));
export const pdf = handler(async (req, res) => { const { buffer, filename } = await est.quotationPdf(req.user, id(req)); sendBuffer(res, buffer, 'application/pdf', filename); });
export const uploadDrawing = handler(async (req, res) => { if (!req.file) throw new HttpError(400, 'Choose a file to upload'); res.status(201).json(await est.addAttachment(req.user, id(req), req.file, ip(req))); });
export const drawingFile = handler(async (req, res) => sendFile(res, await est.attachmentFile(req.user, id(req), num(req.params.attachmentId)), { download: req.query.download === '1' }));
export const removeDrawing = handler(async (req, res) => res.json(await est.removeAttachment(req.user, id(req), num(req.params.attachmentId), ip(req))));

export const getBoq = handler(async (req, res) => res.json(await boq.getBoq(req.user, id(req))));
export const createGroup = handler(async (req, res) => res.status(201).json(await boq.createGroup(req.user, id(req), req.body, ip(req))));
export const updateGroup = handler(async (req, res) => res.json(await boq.updateGroup(req.user, id(req), num(req.params.groupId), req.body, ip(req))));
export const removeGroup = handler(async (req, res) => res.json(await boq.removeGroup(req.user, id(req), num(req.params.groupId), ip(req))));
export const createScope = handler(async (req, res) => res.status(201).json(await boq.createScope(req.user, id(req), req.body, ip(req))));
export const updateScope = handler(async (req, res) => res.json(await boq.updateScope(req.user, id(req), num(req.params.scopeId), req.body, ip(req))));
export const removeScope = handler(async (req, res) => res.json(await boq.removeScope(req.user, id(req), num(req.params.scopeId), ip(req))));
export const createItem = handler(async (req, res) => res.status(201).json(await boq.createItem(req.user, id(req), req.body, ip(req))));
export const updateItem = handler(async (req, res) => res.json(await boq.updateItem(req.user, id(req), num(req.params.itemId), req.body, ip(req))));
export const removeItem = handler(async (req, res) => res.json(await boq.removeItem(req.user, id(req), num(req.params.itemId), ip(req))));
export const duplicateItem = handler(async (req, res) => res.status(201).json(await boq.duplicateItem(req.user, id(req), num(req.params.itemId), ip(req))));
export const moveItem = handler(async (req, res) => res.json(await boq.moveItem(req.user, id(req), num(req.params.itemId), req.body, ip(req))));
export const saveSchedule = handler(async (req, res) => res.json(await boq.saveSchedule(req.user, id(req), req.body, ip(req))));
export const listRevisions = handler(async (req, res) => res.json(await boq.listRevisions(req.user, id(req))));
export const proposeRevision = handler(async (req, res) => { const r = await boq.proposeRevision(req.user, id(req), req.body, key(req), ip(req)); res.status(r.created ? 201 : 200).json(r); });
export const decideRevision = (decision) => handler(async (req, res) => res.json(await boq.decideRevision(req.user, id(req), num(req.params.revisionId), decision, req.body, ip(req))));

export const listTemplates = handler(async (req, res) => res.json(await tpl.list(req.user, { status: q(req, 'status'), search: q(req, 'search') })));
export const getTemplate = handler(async (req, res) => res.json(await tpl.getOne(req.user, num(req.params.templateId))));
export const createTemplate = handler(async (req, res) => res.status(201).json(await tpl.create(req.user, req.body, ip(req))));
export const updateTemplate = handler(async (req, res) => res.json(await tpl.update(req.user, num(req.params.templateId), req.body, ip(req))));
export const copyTemplate = handler(async (req, res) => res.status(201).json(await tpl.copy(req.user, num(req.params.templateId), ip(req))));
export const templateStatus = (status) => handler(async (req, res) => res.json(await tpl.setStatus(req.user, num(req.params.templateId), status, ip(req))));
export const removeTemplate = handler(async (req, res) => res.json(await tpl.remove(req.user, num(req.params.templateId), ip(req))));
export const exportTemplate = handler(async (req, res) => res.json(await tpl.exportOne(req.user, num(req.params.templateId), ip(req))));
export const importTemplate = handler(async (req, res) => res.status(201).json(await tpl.importOne(req.user, req.body, ip(req))));
export const saveAsTemplate = handler(async (req, res) => res.status(201).json(await tpl.fromEstimate(req.user, id(req), req.body, ip(req))));

export const projectTracker = handler(async (req, res) => res.json(await tracker.tracker(req.user, num(req.params.projectId))));
export const readiness = handler(async (req, res) => res.json(await boq.readiness(req.user, id(req))));
export const bulkItems = handler(async (req, res) => res.json(await boq.bulkUpdateItems(req.user, id(req), req.body, ip(req))));
export const previewImport = handler(async (req, res) => res.json(await tpl.previewImport(req.user, req.body)));
export const exportTemplateCsv = handler(async (req, res) => { const { name, csv } = await tpl.exportCsv(req.user, num(req.params.templateId), ip(req)); sendBuffer(res, Buffer.from(csv, 'utf8'), 'text/csv; charset=utf-8', `${name.replace(/[^\w -]/g, '').trim() || 'template'}.csv`); });
