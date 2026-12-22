// API client for Vendors, Products and the project procurement workspace. Requests, cookies and CSRF live in ../apiClient.js.
import { query, request, requestBlob } from '../apiClient';

const pr = (projectId) => `/procurement/${projectId}`;
const post = (path, body, key) => request(path, { method: 'POST', body: body ?? {}, headers: key ? { 'Idempotency-Key': key } : {} });

export const vendorApi = {
    list: (params, signal) => request(`/vendors${query(params)}`, { signal }),
    overview: (id, signal) => request(`/vendors/${id}/overview`, { signal }),
    create: (body) => post('/vendors', body),
    update: (id, body) => request(`/vendors/${id}`, { method: 'PATCH', body }),
    setStatus: (id, status, reason) => request(`/vendors/${id}/status`, { method: 'PATCH', body: { status, reason } }),
    remove: (id) => request(`/vendors/${id}`, { method: 'DELETE' }),
};

export const productApi = {
    list: (params, signal) => request(`/products${query(params)}`, { signal }),
    create: (body) => post('/products', body),
    update: (id, body) => request(`/products/${id}`, { method: 'PATCH', body }),
    remove: (id) => request(`/products/${id}`, { method: 'DELETE' }),
};

export const procurementApi = {
    summary: (pid, signal) => request(`${pr(pid)}/summary`, { signal }),
    commitments: (pid, signal) => request(pr(pid), { signal }),
    quotations: (pid, params, signal) => request(`${pr(pid)}/quotations${query(params)}`, { signal }),
    quotation: (pid, id, signal) => request(`${pr(pid)}/quotations/${id}`, { signal }),
    createQuotation: (pid, body, key) => post(`${pr(pid)}/quotations`, body, key),
    updateQuotation: (pid, id, body) => request(`${pr(pid)}/quotations/${id}`, { method: 'PATCH', body }),
    quotationAction: (pid, id, action, body) => post(`${pr(pid)}/quotations/${id}/${action}`, body),
    convert: (pid, id, body) => post(`${pr(pid)}/quotations/${id}/convert`, body),
    orders: (pid, params, signal) => request(`${pr(pid)}/purchase-orders${query(params)}`, { signal }),
    order: (pid, id, signal) => request(`${pr(pid)}/purchase-orders/${id}`, { signal }),
    updateOrder: (pid, id, body) => request(`${pr(pid)}/purchase-orders/${id}`, { method: 'PATCH', body }),
    orderAction: (pid, id, action, body) => post(`${pr(pid)}/purchase-orders/${id}/${action}`, body),
    pay: (pid, id, body, key) => post(`${pr(pid)}/purchase-orders/${id}/payments`, body, key),
    pdf: (pid, id) => requestBlob(`${pr(pid)}/purchase-orders/${id}/pdf`),
    emailPreview: (pid, id) => request(`${pr(pid)}/purchase-orders/${id}/email`),
    sendEmail: (pid, id, body) => post(`${pr(pid)}/purchase-orders/${id}/email`, body),
    whatsapp: (pid, id) => request(`${pr(pid)}/purchase-orders/${id}/whatsapp`),
    bids: (pid, signal) => request(`${pr(pid)}/bid-packages`, { signal }),
    bid: (pid, id, signal) => request(`${pr(pid)}/bid-packages/${id}`, { signal }),
    createBid: (pid, body, key) => post(`${pr(pid)}/bid-packages`, body, key),
    bidAction: (pid, id, action, body) => post(`${pr(pid)}/bid-packages/${id}/${action}`, body),
};
