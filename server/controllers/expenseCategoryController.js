import { handler, ip, pickQuery } from '../utils/controllerHelpers.js';
import * as expenses from '../services/expenseService.js';

export const list = handler(async (req, res) => res.json(await expenses.listCategories(req.user, pickQuery(req.query, ['archived']))));
export const create = handler(async (req, res) => res.status(201).json(await expenses.createCategory(req.user, req.body, ip(req))));
export const update = handler(async (req, res) => res.json(await expenses.updateCategory(req.user, Number(req.params.categoryId), req.body, ip(req))));
