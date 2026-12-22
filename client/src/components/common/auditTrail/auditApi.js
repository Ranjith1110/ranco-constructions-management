import { query, request, requestFile } from '../apiClient';

// Read-only client for /api/audit-trail. There is no way to create, edit or delete an event from the browser.
export const auditApi = {
    list: (params, signal) => request(`/audit-trail${query(params)}`, { signal }),
    filters: (signal) => request('/audit-trail/filters', { signal }),
    one: (id, signal) => request(`/audit-trail/${id}`, { signal }),
    history: (entityType, entityId, params, signal) => request(`/audit-trail/records/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}${query(params)}`, { signal }),
    exportFile: (filters, signal) => requestFile('/audit-trail/export', { method: 'POST', body: filters, signal }),
};
