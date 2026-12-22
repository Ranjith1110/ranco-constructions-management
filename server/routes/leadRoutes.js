import express from 'express';
import {
    addLeadActivity,
    clearLeadFollowUp,
    convertLead,
    createLead,
    deleteLead,
    getLeadActivities,
    getLeadById,
    getLeads,
    exportLeads,
    getEnquirySettings,
    getImportTemplate,
    getOptions,
    importLeads,
    regenerateEnquiryLink,
    updateEnquirySettings,
    getStatistics,
    reopenLead,
    setLeadFollowUp,
    updateLead,
    updateLeadStage,
} from '../controllers/leadController.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { uploadDocument } from '../middleware/uploadMiddleware.js';
import { validateIdParam } from '../middleware/validateMiddleware.js';

const router = express.Router();

// Lead data is internal CRM data: signed-in staff only. The external 'client' and 'vendor' roles are refused.
// Finer role-by-role permissions are a pending business decision and are not invented here.
const staffOnly = [protect, authorizeRoles(...INTERNAL_ROLES)];
router.param('id', validateIdParam);

// Static paths first so they are never read as a lead id.
router.get('/options', staffOnly, getOptions);
router.get('/statistics', staffOnly, getStatistics);

router.get('/export', staffOnly, exportLeads);
router.get('/import/template', staffOnly, getImportTemplate);
router.post('/import', staffOnly, uploadDocument, importLeads);
router.route('/web-enquiry-settings').all(staffOnly).get(getEnquirySettings).patch(updateEnquirySettings);
router.post('/web-enquiry-settings/regenerate-link', staffOnly, regenerateEnquiryLink);

router.route('/').all(staffOnly).get(getLeads).post(createLead);
router.route('/:id').all(staffOnly).get(getLeadById).patch(updateLead).delete(deleteLead);
router.patch('/:id/stage', staffOnly, updateLeadStage);
router.post('/:id/convert', staffOnly, convertLead);
router.post('/:id/reopen', staffOnly, reopenLead);
router.route('/:id/activities').all(staffOnly).get(getLeadActivities).post(addLeadActivity);
router.route('/:id/follow-up').all(staffOnly).patch(setLeadFollowUp).delete(clearLeadFollowUp);

export default router;
