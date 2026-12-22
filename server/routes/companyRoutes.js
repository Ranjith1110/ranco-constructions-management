import express from 'express';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { uploadLogo } from '../middleware/uploadMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';
import * as c from '../controllers/companyController.js';

// /api/company-settings - the company profile (read: finance viewers, write: admin; enforced in the services), the logo,
// the office check-in location and the project-site list. PUT and PATCH on the profile are the same partial update.
const router = express.Router();
router.use(protect, authorizeRoles(...INTERNAL_ROLES));
router.route('/').get(c.read).put(c.update).patch(c.update);
router.route('/logo').get(c.logo).post(uploadLogo, c.uploadLogo).delete(c.removeLogo);
router.route('/office-location').get(c.getOffice).put(c.saveOffice);
router.patch('/office-location/status', c.setOfficeStatus);
router.get('/project-sites', c.listSites);

// Per-project site location, mounted separately at /api/projects/:projectId/site-location.
export const siteLocationRouter = express.Router({ mergeParams: true });
siteLocationRouter.use((req, res, next) => validateIdParam(req, res, next, req.params.projectId, 'projectId'));
siteLocationRouter.use(protect, authorizeRoles(...INTERNAL_ROLES));
siteLocationRouter.route('/').get(c.getSite).put(c.saveSite).delete(c.clearSite);
siteLocationRouter.patch('/status', c.setSiteStatus);

export default router;
