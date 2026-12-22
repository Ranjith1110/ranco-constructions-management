// API client for Lead Management. Requests, cookies and CSRF handling live in ../apiClient.js.
import { ApiError, query, request, requestBlob } from '../apiClient';

export { ApiError };

export const leadApi = {
    options: (signal) => request('/leads/options', { signal }),
    statistics: (signal) => request('/leads/statistics', { signal }),
    list: (params, signal) => request(`/leads${query(params)}`, { signal }),
    get: (id, signal) => request(`/leads/${id}`, { signal }),
    activities: (id, params, signal) => request(`/leads/${id}/activities${query(params)}`, { signal }),
    create: (body, requestKey) => request('/leads', { method: 'POST', body, headers: { 'Idempotency-Key': requestKey } }),
    update: (id, body) => request(`/leads/${id}`, { method: 'PATCH', body }),
    changeStage: (id, stage, extra = {}) => request(`/leads/${id}/stage`, { method: 'PATCH', body: { stage, ...extra } }),
    reopen: (id, body) => request(`/leads/${id}/reopen`, { method: 'POST', body }),
    convert: (id) => request(`/leads/${id}/convert`, { method: 'POST', body: { confirm: true } }),
    logActivity: (id, body) => request(`/leads/${id}/activities`, { method: 'POST', body }),
    setFollowUp: (id, nextFollowUpAt) => request(`/leads/${id}/follow-up`, { method: 'PATCH', body: { next_follow_up_at: nextFollowUpAt } }),
    clearFollowUp: (id) => request(`/leads/${id}/follow-up`, { method: 'DELETE' }),
    remove: (id) => request(`/leads/${id}`, { method: 'DELETE' }),
    // CSV import / export and web enquiry settings (Vasantha's own implementation).
    importCsv: (file, commit) => {
        const form = new FormData();
        form.append('commit', commit ? 'true' : 'false');
        form.append('file', file);
        return request('/leads/import', { method: 'POST', body: form });
    },
    templateBlob: () => requestBlob('/leads/import/template'),
    exportBlob: (params, signal) => requestBlob(`/leads/export${query(params)}`, { signal }),
    enquirySettings: (signal) => request('/leads/web-enquiry-settings', { signal }),
    updateEnquirySettings: (body) => request('/leads/web-enquiry-settings', { method: 'PATCH', body }),
    regenerateEnquiryLink: () => request('/leads/web-enquiry-settings/regenerate-link', { method: 'POST' }),
};
