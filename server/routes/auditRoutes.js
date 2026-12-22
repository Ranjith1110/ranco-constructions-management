import express from 'express';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';
import * as c from '../controllers/auditController.js';

// /api/audit-trail - read-only business history for administrators. Intentionally no POST/PATCH/PUT/DELETE on events
// (the only POST is the export, which creates a file, not an event).
const router = express.Router();
router.param('id', validateIdParam);
router.use(protect, authorizeRoles('admin'));

router.get('/', c.list);
router.get('/filters', c.filters);
router.get('/records/:entityType/:entityId', c.history);
router.post('/export', c.exportXlsx);
router.get('/:id', c.one);

export default router;
