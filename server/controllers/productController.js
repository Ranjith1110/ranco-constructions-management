import * as service from '../services/productService.js';
import { handler, ip, num, queryText } from '../utils/controllerHelpers.js';

export const list = handler(async (req, res) => res.json(await service.list(req.user, {
    search: queryText(req.query.search, 'Search'), status: queryText(req.query.status, 'Status'), category: queryText(req.query.category, 'Category'),
    page: queryText(req.query.page, 'Page'), limit: queryText(req.query.limit, 'Limit'),
})));
export const one = handler(async (req, res) => res.json(await service.getOne(req.user, num(req.params.productId))));
export const create = handler(async (req, res) => res.status(201).json({ product: await service.create(req.user, req.body, ip(req)) }));
export const update = handler(async (req, res) => res.json({ product: await service.update(req.user, num(req.params.productId), req.body, ip(req)) }));
export const remove = handler(async (req, res) => res.json(await service.remove(req.user, num(req.params.productId), ip(req))));
