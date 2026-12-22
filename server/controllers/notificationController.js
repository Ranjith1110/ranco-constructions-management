import { handler, num, pickQuery } from '../utils/controllerHelpers.js';
import * as service from '../services/notificationService.js';

export const list = handler(async (req, res) => res.json(await service.list(req.user, pickQuery(req.query, ['unread', 'status', 'module', 'type', 'search', 'page', 'limit']))));
export const read = handler(async (req, res) => res.json(await service.markRead(req.user, num(req.params.id))));
export const readAll = handler(async (req, res) => res.json(await service.markAllRead(req.user)));
export const unreadCount = handler(async (req, res) => res.json(await service.unreadCount(req.user)));
export const archive = handler(async (req, res) => res.json(await service.archive(req.user, num(req.params.id))));
