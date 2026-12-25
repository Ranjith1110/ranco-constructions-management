import express from 'express';
import { parseListQuery } from '../controllers/userController.js';
import { protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';
import { recordAudit } from '../models/authModel.js';
import { uploadLogo } from '../middleware/uploadMiddleware.js';
import * as branding from '../services/brandingService.js';
import * as users from '../services/userService.js';
import * as languages from '../services/languageService.js';
import { handler, ip } from '../utils/controllerHelpers.js';
import { HttpError } from '../utils/httpError.js';
import { sendLogo } from '../utils/sendLogo.js';

const router = express.Router();
router.param('adminId', validateIdParam);

// Super Admin only. A refused attempt by anyone else is audited.
router.use(protect, async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (req.user.role === 'super_admin') return next();
    try {
        await recordAudit(null, { event: 'unauthorized_privileged_attempt', actorId: req.user.id, detail: { method: req.method, path: req.baseUrl + req.path }, ip: req.ip });
    } catch {
        /* an audit failure must not turn a refusal into an error */
    }
    return res.status(403).json({ message: 'Access denied for this role' });
});

const context = (req) => ({ ip: ip(req) });
const id = (req) => Number(req.params.adminId);

// Administrator accounts. The role is never read from the request.
router.get('/admins', handler(async (req, res) => res.json(await users.list({ ...parseListQuery(req.query), role: 'admin' }))));
router.post('/admins', handler(async (req, res) => res.status(201).json(await users.create(req.body, req.user, context(req), 'admins'))));
router.get('/admins/:adminId', handler(async (req, res) => res.json(await users.get(id(req), req.user, 'admins'))));
router.patch('/admins/:adminId', handler(async (req, res) => res.json(await users.update(id(req), req.body, req.user, context(req), 'admins'))));
router.patch('/admins/:adminId/status', handler(async (req, res) => res.json(await users.changeStatus(id(req), req.body, req.user, context(req), 'admins'))));
router.post('/admins/:adminId/reset-password', handler(async (req, res) => res.json(await users.resetPassword(id(req), req.body, req.user, context(req), 'admins'))));

// Companies and their branding. Saving accepts JSON, or multipart with the JSON in "config" and a new logo in "file".
const config = (req) => {
    if (!req.is('multipart/form-data')) return req.body;
    try {
        return JSON.parse(req.body.config);
    } catch {
        throw new HttpError(400, 'The branding configuration could not be read');
    }
};
router.get('/branding-defaults', (req, res) => res.json(branding.defaults()));
router.get('/companies', handler(async (req, res) => res.json(await branding.listCompanies())));
router.post('/companies', handler(async (req, res) => res.status(201).json(await branding.createCompany(req.user, req.body, ip(req)))));
router.get('/companies/:companyId/branding', handler(async (req, res) => res.json(await branding.editor(req.params.companyId))));
router.put('/companies/:companyId/branding', uploadLogo, handler(async (req, res) => res.json(await branding.save(req.user, req.params.companyId, config(req), req.file, ip(req)))));
router.post('/companies/:companyId/branding/reset', handler(async (req, res) => res.json(await branding.reset(req.user, req.params.companyId, req.body, ip(req)))));
router.get('/companies/:companyId/logo', handler(async (req, res) => sendLogo(res, await branding.companyLogo(req.params.companyId))));

// Language management. Super Admin only, by the guard at the top of this router.
router.get('/languages', handler(async (req, res) => res.json(await languages.overview())));
router.put('/languages/platform', handler(async (req, res) => res.json(await languages.savePlatform(req.user, req.body, ip(req)))));
router.put('/languages/companies/:companyId', handler(async (req, res) => res.json(await languages.saveCompany(req.user, req.params.companyId, req.body, ip(req)))));

export default router;
