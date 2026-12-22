import express from 'express';
import { createClient, deleteClient, getClientById, getClients, getLifecycle, getOptions, getStatistics, restoreClient, updateClient } from '../controllers/clientController.js';
import * as overview from '../controllers/clientOverviewController.js';
import { uploadDocument } from '../middleware/uploadMiddleware.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

const router = express.Router();

// Client records hold customer contact details: signed-in staff only ('client' and 'vendor' are refused). Creating and
// editing is further limited to admin and project_manager inside the service. A client record is not a login account.
const staffOnly = [protect, authorizeRoles(...INTERNAL_ROLES)];
router.param('id', validateIdParam);
router.param('docId', validateIdParam);

router.get('/options', staffOnly, getOptions);
router.get('/statistics', staffOnly, getStatistics);
router.get('/lifecycle', staffOnly, getLifecycle);
router.route('/').all(staffOnly).get(getClients).post(createClient);
router.get('/:id/projects', staffOnly, overview.projects);
router.get('/:id/invoices', staffOnly, overview.invoices);
router.route('/:id/documents').all(staffOnly).get(overview.documents).post(uploadDocument, overview.upload);
router.get('/:id/documents/:docId/file', staffOnly, overview.file);
router.delete('/:id/documents/:docId', staffOnly, overview.remove);
router.post('/:id/restore', staffOnly, authorizeRoles('admin'), restoreClient);
router.route('/:id').all(staffOnly).get(getClientById).patch(updateClient).delete(authorizeRoles('admin'), deleteClient);

export default router;
