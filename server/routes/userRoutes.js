import express from 'express';
import {
    createUser,
    deleteUser,
    getStatistics,
    getUser,
    listRoles,
    listUsers,
    resetUserPassword,
    updateUser,
    updateUserRole,
    updateUserStatus,
} from '../controllers/userController.js';
import { protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';
import { recordAudit } from '../models/authModel.js';

const router = express.Router();
router.param('userId', validateIdParam);

// Admin-only. A refused attempt by a signed-in non-admin is audited as an unauthorized privileged operation.
const adminOnly = [
    protect,
    async (req, res, next) => {
        if (req.user.role === 'admin') return next();
        try {
            await recordAudit(null, { event: 'unauthorized_privileged_attempt', actorId: req.user.id, detail: { method: req.method, path: req.baseUrl + req.path }, ip: req.ip });
        } catch {
            /* an audit failure must not turn a refusal into an error */
        }
        return res.status(403).json({ message: 'Access denied for this role' });
    },
];

// Static paths first so they are never read as a user id.
router.get('/statistics', adminOnly, getStatistics);
router.get('/', adminOnly, listUsers);
router.post('/', adminOnly, createUser);
router.get('/:userId', adminOnly, getUser);
router.patch('/:userId', adminOnly, updateUser);
router.delete('/:userId', adminOnly, deleteUser);
router.patch('/:userId/status', adminOnly, updateUserStatus);
router.patch('/:userId/role', adminOnly, updateUserRole);
router.post('/:userId/reset-password', adminOnly, resetUserPassword);

export const roleRouter = express.Router();
roleRouter.get('/', protect, listRoles);

export default router;
