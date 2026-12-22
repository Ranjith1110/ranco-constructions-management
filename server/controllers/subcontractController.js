import * as service from '../services/subcontractService.js';
import { handler, ip, num, queryText, sendFile } from '../utils/controllerHelpers.js';

const key = (req) => req.get('Idempotency-Key') ?? undefined;
const pid = (req) => num(req.params.id);
const sid = (req) => num(req.params.subId);


export const list = handler(async (req, res) => res.json(await service.list(req.user, pid(req), { search: queryText(req.query.search, 'Search'), status: queryText(req.query.status, 'Status') })));
export const getOne = handler(async (req, res) => res.json(await service.getOne(req.user, pid(req), sid(req))));
export const create = handler(async (req, res) => {
    const result = await service.create(req.user, pid(req), req.body ?? {}, req.files, key(req), ip(req));
    res.status(result.created ? 201 : 200).json({ subcontract: result.subcontract });
});
export const update = handler(async (req, res) => res.json(await service.update(req.user, pid(req), sid(req), req.body, ip(req))));
export const execute = handler(async (req, res) => res.json(await service.execute(req.user, pid(req), sid(req), req.body, ip(req))));
export const setStatus = handler(async (req, res) => res.json(await service.setStatus(req.user, pid(req), sid(req), req.body, ip(req))));
export const listPayments = handler(async (req, res) => res.json(await service.listPayments(req.user, pid(req), sid(req))));
export const recordPayment = handler(async (req, res) => {
    const result = await service.recordPayment(req.user, pid(req), sid(req), req.body, key(req), ip(req));
    res.status(result.created ? 201 : 200).json(result);
});
export const document = handler(async (req, res) => sendFile(res, await service.documentFile(req.user, pid(req), sid(req)), { download: req.query.download === '1' }));
