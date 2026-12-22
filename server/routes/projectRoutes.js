import * as balanceSheet from '../controllers/balanceSheetController.js';
import express from 'express';
import * as c from '../controllers/projectController.js';
import changeOrderRoutes from './changeOrderRoutes.js';
import labourRoutes from './labourRoutes.js';
import subcontractRoutes from './subcontractRoutes.js';
import projectFinanceRoutes from './projectFinanceRoutes.js';
import * as assets from '../controllers/assetController.js';
import * as labour from '../controllers/labourController.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { uploadDocument, uploadPhotos } from '../middleware/uploadMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

const router = express.Router();

// Project data is internal. The external 'client' and 'vendor' roles are refused; what each internal role may do inside
// a project (managers: everything, engineers: assigned projects only, accountant/procurement: read-only) is enforced in
// services/projectAccess.js. Module-level permission management is a later phase.
const staffOnly = [protect, authorizeRoles(...INTERNAL_ROLES)];
['id', 'phaseId', 'updateId', 'photoId', 'documentId', 'workerId'].forEach((name) => router.param(name, validateIdParam));

router.get('/options', staffOnly, c.getOptions);
router.get('/statistics', staffOnly, c.getStatistics);

router.route('/').all(staffOnly).get(c.getProjects).post(c.createProject);
router.post('/:id/restore', staffOnly, c.restoreProject);
router.route('/:id').all(staffOnly).get(c.getProjectById).patch(c.updateProject).delete(c.deleteProject);

router.route('/:id/phases').all(staffOnly).get(c.getPhases).post(c.createPhase);
router.route('/:id/phases/:phaseId').all(staffOnly).patch(c.updatePhase).delete(c.deletePhase);

router.route('/:id/tracking').all(staffOnly).get(c.getTracking).post(uploadPhotos, c.createTracking);
router.route('/:id/tracking/:updateId').all(staffOnly).patch(c.updateTracking).delete(c.deleteTracking);
router.post('/:id/tracking/:updateId/photos', staffOnly, uploadPhotos, c.addTrackingPhotos);
router.route('/:id/tracking/:updateId/photos/:photoId').all(staffOnly).get(c.getTrackingPhoto).delete(c.deleteTrackingPhoto);

router.get('/:id/balance-sheet', staffOnly, balanceSheet.get);
router.get('/:id/balance-sheet/export.xlsx', staffOnly, balanceSheet.exportExcel);
router.get('/:id/balance-sheet/export.pdf', staffOnly, balanceSheet.exportPdf);
router.use('/:id/change-orders', staffOnly, changeOrderRoutes);
router.use('/:id/finance', staffOnly, projectFinanceRoutes);
router.use('/:id/labour', staffOnly, labourRoutes);
router.use('/:id/subcontractors', staffOnly, subcontractRoutes);
router.get('/:id/equipment', staffOnly, assets.projectEquipment);
router.post('/:id/equipment/deploy', staffOnly, assets.projectDeploy);
router.post('/:id/equipment/post-costs', staffOnly, assets.postCosts);
router.route('/:id/phases/:phaseId/crew').all(staffOnly).get(labour.crew).post(labour.assignCrew);
router.delete('/:id/phases/:phaseId/crew/:workerId', staffOnly, labour.removeCrew);

router.route('/:id/documents').all(staffOnly).get(c.getDocuments).post(uploadDocument, c.uploadDocument);
router.get('/:id/documents/:documentId/file', staffOnly, c.getDocumentFile);
router.delete('/:id/documents/:documentId', staffOnly, c.deleteDocument);

export default router;
