import express from 'express';
import { protect, authorizeRoles } from '../middleware/authMiddleware.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';
import * as c from '../controllers/notificationController.js';

const router = express.Router();
router.use(protect, authorizeRoles(...INTERNAL_ROLES));
router.param('id', validateIdParam);
router.get('/', c.list);
router.get('/unread-count', c.unreadCount);
router.patch('/read-all', c.readAll);
router.patch('/:id/read', c.read);
router.patch('/:id/archive', c.archive);
router.post('/read-all', c.readAll);
router.post('/:id/read', c.read);
export default router;
