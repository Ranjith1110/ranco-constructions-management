// API client for Inventory. Requests, cookies and CSRF handling live in ../apiClient.js.
import { query, request, requestBlob } from '../apiClient';

const post = (path, body, key) => request(`/inventory${path}`, { method: 'POST', body: body ?? {}, headers: key ? { 'Idempotency-Key': key } : {} });
const get = (path, params, signal) => request(`/inventory${path}${query(params)}`, { signal });

export const inventoryApi = {
    units: (signal) => get('/units', {}, signal),
    categories: (signal) => get('/categories', {}, signal),
    saveCategory: (id, body) => request(`/inventory/categories${id ? `/${id}` : ''}`, { method: id ? 'PATCH' : 'POST', body }),
    materials: (params, signal) => get('/materials', params, signal),
    createMaterial: (body) => post('/materials', body),
    updateMaterial: (id, body) => request(`/inventory/materials/${id}`, { method: 'PATCH', body }),
    deleteMaterial: (id) => request(`/inventory/materials/${id}`, { method: 'DELETE' }),
    locations: (params, signal) => get('/locations', params, signal),
    createLocation: (body) => post('/locations', body),
    updateLocation: (id, body) => request(`/inventory/locations/${id}`, { method: 'PATCH', body }),
    deleteLocation: (id) => request(`/inventory/locations/${id}`, { method: 'DELETE' }),
    staff: (signal) => get('/staff-options', {}, signal),
    products: (signal) => get('/product-options', {}, signal),
    projects: (signal) => get('/project-options', {}, signal),

    stock: (params, signal) => get('/stock', params, signal),
    summary: (params, signal) => get('/stock/summary', params, signal),
    movements: (params, signal) => get('/movements', params, signal),
    adjustments: (params, signal) => get('/adjustments', params, signal),
    adjust: (body, key) => post('/adjustments', body, key),

    orders: (params, signal) => get('/purchase-orders', params, signal),
    orderLines: (id, signal) => get(`/purchase-orders/${id}`, {}, signal),
    receipts: (params, signal) => get('/receipts', params, signal),
    receipt: (id, signal) => get(`/receipts/${id}`, {}, signal),
    receive: (body, key) => post('/receipts', body, key),

    issues: (params, signal) => get('/issues', params, signal),
    issue: (id, signal) => get(`/issues/${id}`, {}, signal),
    createIssue: (body, key) => post('/issues', body, key),
    returnIssue: (id, body, key) => post(`/issues/${id}/return`, body, key),

    transfers: (params, signal) => get('/transfers', params, signal),
    transfer: (id, signal) => get(`/transfers/${id}`, {}, signal),
    createTransfer: (body, key) => post('/transfers', body, key),
    transferAction: (id, action, body) => post(`/transfers/${id}/${action}`, body),

    approvals: (params, signal) => get('/approvals', params, signal),
    decide: (type, id, action, body) => post(`/approvals/${type}/${id}/${action}`, body),
    consumption: (params, signal) => get('/consumption', params, signal),
    reconciliation: (signal) => get('/reconciliation', {}, signal),
    exportReport: (report, format, params) => requestBlob(`/inventory/export/${report}/${format}${query(params)}`),
};
