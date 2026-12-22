import { handler } from '../utils/controllerHelpers.js';
import * as service from '../services/dashboardService.js';

export const getDashboardSummary = handler(async (req, res) => res.json(await service.summary(req.user)));
