import express from 'express';
import * as c from '../controllers/estimateController.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';
import { uploadDocument } from '../middleware/uploadMiddleware.js';

const router = express.Router();
// Internal staff only; what each role may see or do is enforced in services/estimateAccess.js (cost rates and margins are admin / project manager only).
const staff = [protect, authorizeRoles(...INTERNAL_ROLES)];
['id', 'categoryId', 'templateId', 'groupId', 'scopeId', 'itemId', 'revisionId', 'attachmentId', 'projectId'].forEach((n) => router.param(n, validateIdParam));

router.get('/options', staff, c.options);
router.route('/categories').all(staff).get(c.listCategories).post(c.createCategory);
router.route('/categories/:categoryId').all(staff).patch(c.updateCategory).delete(c.removeCategory);

router.route('/templates').all(staff).get(c.listTemplates).post(c.createTemplate);
router.post('/templates/import/preview', staff, c.previewImport);
router.post('/templates/import', staff, c.importTemplate);
router.route('/templates/:templateId').all(staff).get(c.getTemplate).patch(c.updateTemplate).delete(c.removeTemplate);
router.post('/templates/:templateId/copy', staff, c.copyTemplate);
router.post('/templates/:templateId/archive', staff, c.templateStatus('archived'));
router.post('/templates/:templateId/restore', staff, c.templateStatus('active'));
router.get('/templates/:templateId/export', staff, c.exportTemplate);
router.get('/templates/:templateId/export.csv', staff, c.exportTemplateCsv);

router.get('/tracker/:projectId', staff, c.projectTracker);

router.route('/').all(staff).get(c.list).post(c.create);
router.route('/:id').all(staff).get(c.getOne).patch(c.update).delete(c.remove);
router.post('/:id/archive', staff, c.archive(false));
router.post('/:id/restore', staff, c.archive(true));
router.post('/:id/actions/:action', staff, c.action);
router.post('/:id/convert', staff, c.convert);
router.get('/:id/document', staff, c.document);
router.get('/:id/pdf', staff, c.pdf);
router.post('/:id/drawings', staff, uploadDocument, c.uploadDrawing);
router.route('/:id/drawings/:attachmentId').all(staff).get(c.drawingFile).delete(c.removeDrawing);

router.get('/:id/boq', staff, c.getBoq);
router.post('/:id/groups', staff, c.createGroup);
router.route('/:id/groups/:groupId').all(staff).patch(c.updateGroup).delete(c.removeGroup);
router.post('/:id/scopes', staff, c.createScope);
router.route('/:id/scopes/:scopeId').all(staff).patch(c.updateScope).delete(c.removeScope);
router.post('/:id/items', staff, c.createItem);
router.patch('/:id/items-bulk', staff, c.bulkItems);
router.get('/:id/readiness', staff, c.readiness);
router.route('/:id/items/:itemId').all(staff).patch(c.updateItem).delete(c.removeItem);
router.post('/:id/items/:itemId/duplicate', staff, c.duplicateItem);
router.post('/:id/items/:itemId/move', staff, c.moveItem);
router.put('/:id/payment-schedule', staff, c.saveSchedule);
router.route('/:id/revisions').all(staff).get(c.listRevisions).post(c.proposeRevision);
router.post('/:id/revisions/:revisionId/approve', staff, c.decideRevision('approve'));
router.post('/:id/revisions/:revisionId/reject', staff, c.decideRevision('reject'));
router.post('/:id/save-as-template', staff, c.saveAsTemplate);

export default router;
