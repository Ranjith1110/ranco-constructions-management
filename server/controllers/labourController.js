import * as service from '../services/labourService.js';
import { requireBody } from '../services/projectValidation.js';
import { handler, ip, num, queryDate, queryText } from '../utils/controllerHelpers.js';

const key = (req) => req.get('Idempotency-Key') ?? undefined;

export const categories = handler(async (req, res) => res.json({ categories: await service.listCategories() }));
export const createCategory = handler(async (req, res) => res.status(201).json({ category: await service.createCategory(req.user, requireBody(req.body), ip(req)) }));

export const updateCategory = handler(async (req, res) => res.json(await service.updateCategory(req.user, num(req.params.categoryId), requireBody(req.body), ip(req))));
export const deleteCategory = handler(async (req, res) => res.json(await service.deleteCategory(req.user, num(req.params.categoryId), ip(req))));

export const list = handler(async (req, res) => res.json(await service.list(req.user, num(req.params.id), { search: queryText(req.query.search, 'Search'), status: queryText(req.query.status, 'Status') })));
export const create = handler(async (req, res) => {
    const result = await service.create(req.user, num(req.params.id), req.body, key(req), ip(req));
    res.status(result.created ? 201 : 200).json({ worker: result.worker });
});
export const update = handler(async (req, res) => res.json(await service.update(req.user, num(req.params.id), num(req.params.labourId), req.body, ip(req))));

export const attendance = handler(async (req, res) => res.json(await service.attendance(req.user, num(req.params.id))));
export const markAttendance = handler(async (req, res) => res.json(await service.markAttendance(req.user, num(req.params.id), req.body, ip(req))));
export const costReport = handler(async (req, res) => res.json(await service.costReport(req.user, num(req.params.id), { from: queryDate(req.query.from, 'From'), to: queryDate(req.query.to, 'To') })));
export const listPayments = handler(async (req, res) => res.json(await service.listPayments(req.user, num(req.params.id), num(req.params.labourId))));
export const recordPayment = handler(async (req, res) => {
    const result = await service.recordPayment(req.user, num(req.params.id), num(req.params.labourId), req.body, key(req), ip(req));
    res.status(result.created ? 201 : 200).json(result);
});
export const bulkPayments = handler(async (req, res) => {
    const result = await service.bulkPayments(req.user, num(req.params.id), req.body, key(req), ip(req));
    res.status(result.created ? 201 : 200).json(result);
});

export const crew = handler(async (req, res) => res.json(await service.crew(req.user, num(req.params.id), num(req.params.phaseId))));
export const assignCrew = handler(async (req, res) => res.status(201).json(await service.assignCrew(req.user, num(req.params.id), num(req.params.phaseId), req.body, ip(req))));
export const removeCrew = handler(async (req, res) => res.json(await service.removeCrew(req.user, num(req.params.id), num(req.params.phaseId), num(req.params.workerId), ip(req))));
