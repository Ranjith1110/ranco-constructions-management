import pool from '../config/db.js';
import { findCompany } from '../services/brandingService.js';
import * as workflow from '../services/workflowService.js';
import { handler } from '../utils/controllerHelpers.js';

// The restrictions of the company named in ?company_id, or the default without one. Super Admin only (see the routes).
const restrictedFor = async (req) => workflow.roleRestrictions(req.query.company_id ? (await findCompany(pool, req.query.company_id)).id : null);

export const roles = handler(async (req, res) => res.json({ roles: workflow.listRoles(await restrictedFor(req)) }));
export const modules = handler(async (req, res) => res.json({ modules: workflow.listModules() }));
export const summary = handler(async (req, res) => res.json({ summary: workflow.summary(await restrictedFor(req)) }));
export const journey = handler(async (req, res) => res.json(workflow.journey(req.params.role, await restrictedFor(req))));
export const matrix = handler(async (req, res) => res.json(workflow.matrix(req.query, await restrictedFor(req))));
