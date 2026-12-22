import * as service from '../services/fieldOperationsService.js';
import * as labour from '../services/labourService.js';
import { requireBody } from '../services/projectValidation.js';
import { handler, ip, num, pickQuery } from '../utils/controllerHelpers.js';

const Q = ['project_id', 'date', 'range', 'from', 'to', 'view', 'page', 'limit', 'worker', 'category_id', 'status', 'search', 'assignment_id'];
const key = (req) => req.get('Idempotency-Key') ?? undefined;

export const projects = handler(async (req, res) => res.json(await service.projects(req.user)));
export const daily = handler(async (req, res) => res.json(await service.daily(req.user, pickQuery(req.query, Q))));
export const mark = handler(async (req, res) => res.json(await service.mark(req.user, requireBody(req.body), ip(req))));
export const records = handler(async (req, res) => res.json(await service.records(req.user, pickQuery(req.query, Q))));
export const workerHistory = handler(async (req, res) => res.json(await service.workerHistory(req.user, pickQuery(req.query, Q))));
export const register = handler(async (req, res) => res.json(await service.register(req.user, pickQuery(req.query, Q))));
export const addLabour = handler(async (req, res) => {
    const result = await labour.createWorker(req.user, requireBody(req.body), key(req), ip(req));
    res.status(result.created ? 201 : 200).json({ worker: result.worker, created: result.created });
});
export const updateLabour = handler(async (req, res) => res.json(await labour.updateWorker(req.user, num(req.params.workerId), req.body, ip(req))));
