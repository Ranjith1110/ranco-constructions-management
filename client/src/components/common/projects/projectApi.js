// API client for Project Management. Requests, cookies and CSRF handling live in ../apiClient.js.
import { ApiError, query, request, requestBlob } from '../apiClient';

export { ApiError };

const base = (id) => `/projects/${id}`;

export const projectApi = {
    options: (signal) => request('/projects/options', { signal }),
    statistics: (signal) => request('/projects/statistics', { signal }),
    list: (params, signal) => request(`/projects${query(params)}`, { signal }),
    get: (id, signal) => request(base(id), { signal }),
    create: (body, requestKey) => request('/projects', { method: 'POST', body, headers: { 'Idempotency-Key': requestKey } }),
    update: (id, body) => request(base(id), { method: 'PATCH', body }),
    remove: (id) => request(base(id), { method: 'DELETE' }),
    restore: (id) => request(`${base(id)}/restore`, { method: 'POST' }),

    phases: (id, signal) => request(`${base(id)}/phases`, { signal }),
    createPhase: (id, body) => request(`${base(id)}/phases`, { method: 'POST', body }),
    updatePhase: (id, phaseId, body) => request(`${base(id)}/phases/${phaseId}`, { method: 'PATCH', body }),
    removePhase: (id, phaseId) => request(`${base(id)}/phases/${phaseId}`, { method: 'DELETE' }),

    tracking: (id, params, signal) => request(`${base(id)}/tracking${query(params)}`, { signal }),
    postUpdate: (id, form, requestKey) => request(`${base(id)}/tracking`, { method: 'POST', body: form, headers: { 'Idempotency-Key': requestKey } }),
    updateUpdate: (id, updateId, body) => request(`${base(id)}/tracking/${updateId}`, { method: 'PATCH', body }),
    removeUpdate: (id, updateId) => request(`${base(id)}/tracking/${updateId}`, { method: 'DELETE' }),
    addPhotos: (id, updateId, form) => request(`${base(id)}/tracking/${updateId}/photos`, { method: 'POST', body: form }),
    removePhoto: (id, updateId, photoId) => request(`${base(id)}/tracking/${updateId}/photos/${photoId}`, { method: 'DELETE' }),
    photo: (id, updateId, photoId, signal) => requestBlob(`${base(id)}/tracking/${updateId}/photos/${photoId}`, { signal }),

    documents: (id, params, signal) => request(`${base(id)}/documents${query(params)}`, { signal }),
    uploadDocument: (id, form, requestKey) => request(`${base(id)}/documents`, { method: 'POST', body: form, headers: { 'Idempotency-Key': requestKey } }),
    removeDocument: (id, documentId) => request(`${base(id)}/documents/${documentId}`, { method: 'DELETE' }),
    documentFile: (id, documentId, signal) => requestBlob(`${base(id)}/documents/${documentId}/file`, { signal }),

    // Change orders
    changeOrders: (id, params, signal) => request(`${base(id)}/change-orders${query(params)}`, { signal }),
    changeOrder: (id, coId, signal) => request(`${base(id)}/change-orders/${coId}`, { signal }),
    createChangeOrder: (id, form, requestKey) => request(`${base(id)}/change-orders`, { method: 'POST', body: form, headers: { 'Idempotency-Key': requestKey } }),
    updateChangeOrder: (id, coId, body) => request(`${base(id)}/change-orders/${coId}`, { method: 'PATCH', body }),
    changeOrderAction: (id, coId, action, body = {}) => request(`${base(id)}/change-orders/${coId}/${action}`, { method: 'POST', body }),
    changeOrderPayment: (id, coId, body, requestKey) => request(`${base(id)}/change-orders/${coId}/payments`, { method: 'POST', body, headers: { 'Idempotency-Key': requestKey } }),
    changeOrderFile: (id, coId, attachmentId, signal) => requestBlob(`${base(id)}/change-orders/${coId}/attachments/${attachmentId}`, { signal }),
    labour: (id, params, signal) => request(`${base(id)}/labour${query(params)}`, { signal }),
    labourCategories: (signal) => request('/labour/categories', { signal }),
    createLabourCategory: (body) => request('/labour/categories', { method: 'POST', body }),
    createLabour: (id, body, requestKey) => request(`${base(id)}/labour`, { method: 'POST', body, headers: { 'Idempotency-Key': requestKey } }),
    updateLabour: (id, labourId, body) => request(`${base(id)}/labour/${labourId}`, { method: 'PATCH', body }),
    attendance: (id, signal) => request(`${base(id)}/labour/attendance`, { signal }),
    markAttendance: (id, entries) => request(`${base(id)}/labour/attendance`, { method: 'PUT', body: { entries } }),
    labourCost: (id, params, signal) => request(`${base(id)}/labour/cost-report${query(params)}`, { signal }),
    labourPayments: (id, labourId, signal) => request(`${base(id)}/labour/${labourId}/payments`, { signal }),
    payLabour: (id, labourId, body, requestKey) => request(`${base(id)}/labour/${labourId}/payments`, { method: 'POST', body, headers: { 'Idempotency-Key': requestKey } }),
    bulkPayLabour: (id, body, requestKey) => request(`${base(id)}/labour/bulk-payments`, { method: 'POST', body, headers: { 'Idempotency-Key': requestKey } }),
    phaseCrew: (id, phaseId, signal) => request(`${base(id)}/phases/${phaseId}/crew`, { signal }),
    assignCrew: (id, phaseId, workerIds) => request(`${base(id)}/phases/${phaseId}/crew`, { method: 'POST', body: { worker_ids: workerIds } }),
    removeCrew: (id, phaseId, workerId) => request(`${base(id)}/phases/${phaseId}/crew/${workerId}`, { method: 'DELETE' }),
    vendors: (params, signal) => request(`/vendors${query(params)}`, { signal }),
    createVendor: (body) => request('/vendors', { method: 'POST', body }),
    subcontracts: (id, params, signal) => request(`${base(id)}/subcontractors${query(params)}`, { signal }),
    subcontract: (id, subId, signal) => request(`${base(id)}/subcontractors/${subId}`, { signal }),
    createSubcontract: (id, form, requestKey) => request(`${base(id)}/subcontractors`, { method: 'POST', body: form, headers: { 'Idempotency-Key': requestKey } }),
    updateSubcontract: (id, subId, body) => request(`${base(id)}/subcontractors/${subId}`, { method: 'PATCH', body }),
    executeSubcontract: (id, subId, body) => request(`${base(id)}/subcontractors/${subId}/execute`, { method: 'POST', body }),
    subcontractStatus: (id, subId, body) => request(`${base(id)}/subcontractors/${subId}/status`, { method: 'POST', body }),
    subcontractPayments: (id, subId, signal) => request(`${base(id)}/subcontractors/${subId}/payments`, { signal }),
    paySubcontract: (id, subId, body, requestKey) => request(`${base(id)}/subcontractors/${subId}/payments`, { method: 'POST', body, headers: { 'Idempotency-Key': requestKey } }),
    subcontractDocument: (id, subId, signal) => requestBlob(`${base(id)}/subcontractors/${subId}/document`, { signal }),
    balanceSheet: (id, params, signal) => request(`${base(id)}/balance-sheet${query(params)}`, { signal }),
    balanceSheetExport: (id, kind, params) => requestBlob(`${base(id)}/balance-sheet/export.${kind}${query(params)}`),
    changeOrderExport: (id, kind, params) => requestBlob(`${base(id)}/change-orders/export/${kind}${query(params)}`),
};
