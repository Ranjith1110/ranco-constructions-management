// API client for Client Management. Requests, cookies and CSRF handling live in ../apiClient.js.
import { ApiError, query, request, requestBlob } from '../apiClient';

export { ApiError };

export const clientApi = {
    options: (signal) => request('/clients/options', { signal }),
    statistics: (signal) => request('/clients/statistics', { signal }),
    list: (params, signal) => request(`/clients${query(params)}`, { signal }),
    lifecycle: (params, signal) => request(`/clients/lifecycle${query(params)}`, { signal }),
    get: (id, signal) => request(`/clients/${id}`, { signal }),
    create: (body, requestKey) => request('/clients', { method: 'POST', body, headers: { 'Idempotency-Key': requestKey } }),
    projects: (id, signal) => request(`/clients/${id}/projects`, { signal }),
    invoices: (id, signal) => request(`/clients/${id}/invoices`, { signal }),
    documents: (id, params, signal) => request(`/clients/${id}/documents${query(params)}`, { signal }),
    uploadDocument: (id, form, requestKey) => request(`/clients/${id}/documents`, { method: 'POST', body: form, headers: { 'Idempotency-Key': requestKey } }),
    removeDocument: (id, docId) => request(`/clients/${id}/documents/${docId}`, { method: 'DELETE' }),
    documentFile: (id, docId, signal) => requestBlob(`/clients/${id}/documents/${docId}/file`, { signal }),
    projectDocumentFile: (projectId, docId, signal) => requestBlob(`/projects/${projectId}/documents/${docId}/file`, { signal }),
    remove: (id) => request(`/clients/${id}`, { method: 'DELETE' }),
    update: (id, body) => request(`/clients/${id}`, { method: 'PATCH', body }),
};
