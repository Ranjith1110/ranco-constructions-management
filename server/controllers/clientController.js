import { parseListQuery } from './leadController.js';
import * as clientService from '../services/clientService.js';
import { SORT_COLUMNS } from '../models/clientModel.js';
import { HttpError } from '../utils/httpError.js';

const handler = (work) => (req, res, next) => work(req, res).catch(next);

const queryText = (value, label, max = 100) => {
    if (value === undefined || value === '') return undefined;
    if (typeof value !== 'string') throw new HttpError(400, `${label} is not valid`);
    const text = value.trim();
    if (text.length > max) throw new HttpError(400, `${label} is too long`);
    return text || undefined;
};
const queryInt = (value, label, { min, max, fallback }) => {
    const text = queryText(value, label, 12);
    if (text === undefined) return fallback;
    if (!/^\d+$/.test(text) || Number(text) < min || Number(text) > max) throw new HttpError(400, `${label} must be a whole number from ${min} to ${max}`);
    return Number(text);
};
const oneOf = (value, label, options) => {
    const text = queryText(value, label);
    if (text === undefined) return undefined;
    const match = options.find((o) => o.toLowerCase() === text.toLowerCase());
    if (!match) throw new HttpError(400, `${label} is not valid`);
    return match;
};

export const getOptions = handler(async (req, res) => res.json(clientService.getOptions()));
export const getStatistics = handler(async (req, res) => res.json(await clientService.getStatistics()));

export const getClients = handler(async (req, res) => {
    const q = req.query;
    const sort = queryText(q.sort, 'Sort') ?? 'created_at';
    if (!Object.hasOwn(SORT_COLUMNS, sort)) throw new HttpError(400, `Sort must be one of: ${Object.keys(SORT_COLUMNS).join(', ')}`);
    const order = (queryText(q.order, 'Order') ?? 'desc').toLowerCase();
    if (order !== 'asc' && order !== 'desc') throw new HttpError(400, 'Order must be asc or desc');
    const filters = {
        search: queryText(q.search, 'Search', 100),
        status: oneOf(q.status, 'Status', clientService.CLIENT_STATUSES),
        origin: oneOf(q.origin, 'Source', clientService.CLIENT_ORIGINS),
    };
    const paging = { page: queryInt(q.page, 'Page', { min: 1, max: 100000, fallback: 1 }), limit: queryInt(q.limit, 'Limit', { min: 1, max: 100, fallback: 20 }), sort, order };
    res.json(await clientService.listClients(filters, paging, req.user));
});

export const getClientById = handler(async (req, res) => res.json(await clientService.getClient(Number(req.params.id), req.user)));

export const createClient = handler(async (req, res) => {
    const key = req.get('Idempotency-Key') ?? undefined;
    const result = await clientService.createClient(req.body, req.user, { requestId: key });
    res.status(result.created ? 201 : 200).json(result);
});

export const updateClient = handler(async (req, res) => res.json(await clientService.updateClient(Number(req.params.id), req.body, req.user)));

export const deleteClient = handler(async (req, res) => res.json(await clientService.removeClient(Number(req.params.id), req.user, req.ip)));
export const restoreClient = handler(async (req, res) => res.json(await clientService.restoreClient(Number(req.params.id), req.user, req.ip)));

export const getLifecycle = handler(async (req, res) => {
    const { filters, paging } = parseListQuery(req.query);
    res.json(await clientService.lifecycle(filters, paging));
});
