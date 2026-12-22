import express from 'express';
import * as c from '../controllers/fieldOperationsController.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

// /api/field-operations: internal staff only. What each role may see or change inside a project is enforced by
// services/projectAccess.js (the same rules as the project Employees tab); no new permissions are introduced here.
const router = express.Router();
router.param('workerId', validateIdParam);
router.use(protect, authorizeRoles(...INTERNAL_ROLES));

router.get('/projects', c.projects);
router.route('/attendance').get(c.daily).put(c.mark);
router.get('/attendance/records', c.records);
router.get('/attendance/worker-history', c.workerHistory);
router.get('/labour-register', c.register);
router.post('/labour', c.addLabour);
router.patch('/labour/:workerId', c.updateLabour);

export default router;
