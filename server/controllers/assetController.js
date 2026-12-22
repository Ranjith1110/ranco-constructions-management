import * as service from '../services/assetService.js';
import { handler, ip, num, pickQuery, queryDate, queryId, queryText } from '../utils/controllerHelpers.js';

const key = (req) => req.get('Idempotency-Key') ?? undefined;

export const list = handler(async (req, res) => res.json({ assets: await service.listAssets(req.user, pickQuery(req.query, ['search', 'status', 'ownership'])) }));
export const getOne = handler(async (req, res) => res.json(await service.getAsset(req.user, num(req.params.id))));
export const create = handler(async (req, res) => res.status(201).json({ asset: await service.createAsset(req.user, req.body, ip(req)) }));
export const update = handler(async (req, res) => res.json(await service.updateAsset(req.user, num(req.params.id), req.body, ip(req))));
export const deploy = handler(async (req, res) => res.status(201).json(await service.deploy(req.user, num(req.params.id), req.body, ip(req))));
export const returnAsset = handler(async (req, res) => res.json(await service.returnAsset(req.user, num(req.params.id), req.body, ip(req))));

const filters = (req) => ({ project_id: queryId(req.query.project_id, 'Project'), asset_id: queryId(req.query.asset_id, 'Asset'), status: queryText(req.query.status, 'Status'), from: queryDate(req.query.from, 'From'), to: queryDate(req.query.to, 'To') });
export const listUsage = handler(async (req, res) => res.json({ usage: await service.listUsage(req.user, filters(req)) }));
export const submitUsage = handler(async (req, res) => {
    const result = await service.submitUsage(req.user, req.body, key(req), ip(req));
    res.status(result.created ? 201 : 200).json({ usage: result.usage });
});
export const updateUsage = handler(async (req, res) => res.json(await service.updateUsage(req.user, num(req.params.usageId), req.body, ip(req))));
export const approveUsage = handler(async (req, res) => res.json(await service.reviewUsage(req.user, num(req.params.usageId), 'approve', req.body, ip(req))));
export const rejectUsage = handler(async (req, res) => res.json(await service.reviewUsage(req.user, num(req.params.usageId), 'reject', req.body, ip(req))));

export const listMaintenance = handler(async (req, res) => res.json({ maintenance: await service.listMaintenance(req.user, filters(req)) }));
export const createMaintenance = handler(async (req, res) => res.status(201).json(await service.createMaintenance(req.user, req.body, ip(req))));
export const updateMaintenance = handler(async (req, res) => res.json(await service.updateMaintenance(req.user, num(req.params.maintId), req.body, ip(req))));

export const costs = handler(async (req, res) => res.json(await service.costs(req.user, filters(req))));

export const projectEquipment = handler(async (req, res) => res.json(await service.projectEquipment(req.user, num(req.params.id))));
export const projectDeploy = handler(async (req, res) => res.status(201).json(await service.deploy(req.user, num(req.body?.asset_id), { ...req.body, project_id: num(req.params.id) }, ip(req))));
export const postCosts = handler(async (req, res) => {
    const result = await service.postCosts(req.user, num(req.params.id), req.body, key(req), ip(req));
    res.status(result.created ? 201 : 200).json(result);
});
