import * as workflow from '../services/workflowService.js';
import { handler } from '../utils/controllerHelpers.js';

export const roles = handler(async (_req, res) => res.json({ roles: workflow.listRoles(await workflow.roleRestrictions()) }));
export const modules = handler(async (_req, res) => res.json({ modules: workflow.listModules() }));
export const summary = handler(async (_req, res) => res.json({ summary: workflow.summary(await workflow.roleRestrictions()) }));
export const journey = handler(async (req, res) => res.json(workflow.journey(req.params.role, await workflow.roleRestrictions())));
export const matrix = handler(async (req, res) => res.json(workflow.matrix(req.query, await workflow.roleRestrictions())));
