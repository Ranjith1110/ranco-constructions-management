import * as service from '../services/vendorService.js';
import { handler, ip, num, queryText } from '../utils/controllerHelpers.js';

export const list = handler(async (req, res) => res.json(await service.list(req.user, {
    search: queryText(req.query.search, 'Search'), active: queryText(req.query.active, 'Active'), status: queryText(req.query.status, 'Status'),
    type: queryText(req.query.type, 'Type'), page: queryText(req.query.page, 'Page'), limit: queryText(req.query.limit, 'Limit'),
})));
export const create = handler(async (req, res) => res.status(201).json({ vendor: await service.create(req.user, req.body, ip(req)) }));
export const update = handler(async (req, res) => res.json({ vendor: await service.update(req.user, num(req.params.vendorId), req.body, ip(req)) }));
export const setStatus = handler(async (req, res) => res.json({ vendor: await service.setStatus(req.user, num(req.params.vendorId), req.body, ip(req)) }));
export const remove = handler(async (req, res) => res.json(await service.remove(req.user, num(req.params.vendorId), ip(req))));
export const overview = handler(async (req, res) => res.json(await service.overview(req.user, num(req.params.vendorId))));
