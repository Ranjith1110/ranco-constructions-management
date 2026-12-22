import * as service from '../services/changeOrderService.js';
import { requireBody } from '../services/projectValidation.js';
import { handler, ip, num, pickQuery, sendBuffer, sendFile } from '../utils/controllerHelpers.js';

const filters = (req) => pickQuery(req.query, ['search', 'status', 'phase_id', 'category']);
const body = (req) => requireBody(req.body);

export const list = handler(async (req, res) => res.json(await service.list(req.user, num(req.params.id), filters(req))));
export const getOne = handler(async (req, res) => res.json({ change_order: await service.getOne(req.user, num(req.params.id), num(req.params.coId)) }));
export const create = handler(async (req, res) => {
    const result = await service.create(req.user, num(req.params.id), req.body ?? {}, req.files ?? [], req.get('Idempotency-Key') ?? undefined, ip(req));
    res.status(result.created ? 201 : 200).json({ change_order: result.change_order });
});
export const update = handler(async (req, res) => res.json(await service.update(req.user, num(req.params.id), num(req.params.coId), body(req), ip(req))));
export const submit = handler(async (req, res) => res.json(await service.submit(req.user, num(req.params.id), num(req.params.coId), ip(req))));
export const approve = handler(async (req, res) => res.json(await service.approve(req.user, num(req.params.id), num(req.params.coId), body(req), ip(req))));
export const reject = handler(async (req, res) => res.json(await service.reject(req.user, num(req.params.id), num(req.params.coId), body(req), ip(req))));
export const requestRevision = handler(async (req, res) => res.json(await service.requestRevision(req.user, num(req.params.id), num(req.params.coId), body(req), ip(req))));
export const revise = handler(async (req, res) => res.json(await service.revise(req.user, num(req.params.id), num(req.params.coId), body(req), ip(req))));
export const recordPayment = handler(async (req, res) => {
    const result = await service.recordPayment(req.user, num(req.params.id), num(req.params.coId), body(req), req.get('Idempotency-Key') ?? undefined, ip(req));
    res.status(result.created ? 201 : 200).json({ change_order: result.change_order });
});
export const addAttachments = handler(async (req, res) => res.status(201).json(await service.addAttachments(req.user, num(req.params.id), num(req.params.coId), req.files ?? [], ip(req))));
export const getAttachment = handler(async (req, res) => sendFile(res, await service.attachmentFile(req.user, num(req.params.id), num(req.params.coId), num(req.params.attachmentId)), { download: req.query.download === '1' }));
export const exportExcel = handler(async (req, res) => sendBuffer(res, await service.exportExcel(req.user, num(req.params.id), filters(req)), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `change-orders-${req.params.id}.xlsx`));
export const exportPdf = handler(async (req, res) => sendBuffer(res, await service.exportPdf(req.user, num(req.params.id), filters(req)), 'application/pdf', `change-orders-${req.params.id}.pdf`));
