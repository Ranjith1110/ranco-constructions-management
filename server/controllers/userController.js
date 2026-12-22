import { ROLES, ROLE_LABELS } from '../config/roles.js';
import { SORT_COLUMNS } from '../models/userModel.js';
import * as userService from '../services/userService.js';
import { HttpError } from '../utils/httpError.js';

const handler = (work) => (req, res, next) => work(req, res).catch(next);
const contextOf = (req) => ({ ip: req.ip });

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
    const number = Number(text);
    if (!/^\d+$/.test(text) || number < min || number > max) throw new HttpError(400, `${label} must be a whole number from ${min} to ${max}`);
    return number;
};

export function parseListQuery(query) {
    const role = queryText(query.role, 'Role');
    if (role !== undefined && !ROLES.includes(role)) throw new HttpError(400, 'Role filter is not valid');
    const status = queryText(query.status, 'Status');
    if (status !== undefined && !['active', 'inactive'].includes(status)) throw new HttpError(400, 'Status filter is not valid');
    const sort = queryText(query.sort, 'Sort') ?? 'created_at';
    if (!(sort in SORT_COLUMNS)) throw new HttpError(400, `Sort must be one of: ${Object.keys(SORT_COLUMNS).join(', ')}`);
    const order = (queryText(query.order, 'Order') ?? 'desc').toLowerCase();
    if (order !== 'asc' && order !== 'desc') throw new HttpError(400, 'Order must be asc or desc');
    return {
        search: queryText(query.search, 'Search', 100),
        role,
        status,
        sort,
        order,
        page: queryInt(query.page, 'Page', { min: 1, max: 100000, fallback: 1 }),
        limit: queryInt(query.limit, 'Limit', { min: 1, max: 100, fallback: 20 }),
    };
}

export const listUsers = handler(async (req, res) => res.json(await userService.list({ ...parseListQuery(req.query), companyId: req.user.companyId })));
export const getStatistics = handler(async (req, res) => res.json(await userService.statistics(req.user)));
export const getUser = handler(async (req, res) => res.json(await userService.get(Number(req.params.userId), req.user)));
export const createUser = handler(async (req, res) => res.status(201).json(await userService.create(req.body, req.user, contextOf(req))));
export const updateUser = handler(async (req, res) => res.json(await userService.update(Number(req.params.userId), req.body, req.user, contextOf(req))));
export const updateUserStatus = handler(async (req, res) => res.json(await userService.changeStatus(Number(req.params.userId), req.body, req.user, contextOf(req))));
export const updateUserRole = handler(async (req, res) => res.json(await userService.changeRole(Number(req.params.userId), req.body, req.user, contextOf(req))));
export const resetUserPassword = handler(async (req, res) => res.json(await userService.resetPassword(Number(req.params.userId), req.body, req.user, contextOf(req))));

export const listRoles = (req, res) => res.json({ roles: ROLES.map((key) => ({ key, label: ROLE_LABELS[key] })) });
export const deleteUser = handler(async (req, res) => res.json(await userService.remove(Number(req.params.userId), req.user, contextOf(req))));
