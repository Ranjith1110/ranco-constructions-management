// API client for Project Finance, invoices, expense categories and company settings.
import { query, request, requestBlob } from '../../apiClient';

const base = (id) => `/projects/${id}/finance`;
const keyed = (key) => (key ? { 'Idempotency-Key': key } : {});

export const financeApi = {
    overview: (id, params, signal) => request(`${base(id)}${query(params)}`, { signal }),
    transactions: (id, params, signal) => request(`${base(id)}/transactions${query(params)}`, { signal }),
    unallocated: (id, signal) => request(`${base(id)}/income`, { signal }),
    recordIncome: (id, body, key) => request(`${base(id)}/income`, { method: 'POST', body, headers: keyed(key) }),
    expenseOptions: (id, signal) => request(`${base(id)}/expense-options`, { signal }),
    expenses: (id, params, signal) => request(`${base(id)}/expenses${query(params)}`, { signal }),
    recordExpense: (id, body, key) => request(`${base(id)}/expenses`, { method: 'POST', body, headers: keyed(key) }),
    reverseExpense: (id, ledgerId, body) => request(`${base(id)}/expenses/${ledgerId}/reverse`, { method: 'POST', body }),
    invoices: (id, params, signal) => request(`${base(id)}/invoices${query(params)}`, { signal }),
    createInvoice: (id, body, key) => request(`${base(id)}/invoices`, { method: 'POST', body, headers: keyed(key) }),

    invoice: (invoiceId, signal) => request(`/invoices/${invoiceId}`, { signal }),
    updateInvoice: (invoiceId, body) => request(`/invoices/${invoiceId}`, { method: 'PATCH', body }),
    issueInvoice: (invoiceId) => request(`/invoices/${invoiceId}/issue`, { method: 'POST', body: {} }),
    cancelInvoice: (invoiceId, body) => request(`/invoices/${invoiceId}/cancel`, { method: 'POST', body }),
    payInvoice: (invoiceId, body, key) => request(`/invoices/${invoiceId}/payments`, { method: 'POST', body, headers: keyed(key) }),
    allocateAdvance: (invoiceId, body) => request(`/invoices/${invoiceId}/allocate-advance`, { method: 'POST', body }),
    invoicePdf: (invoiceId, signal) => requestBlob(`/invoices/${invoiceId}/pdf`, { signal }),
    emailPreview: (invoiceId, signal) => request(`/invoices/${invoiceId}/email`, { signal }),
    sendEmail: (invoiceId, body) => request(`/invoices/${invoiceId}/email`, { method: 'POST', body }),
    whatsapp: (invoiceId) => request(`/invoices/${invoiceId}/whatsapp`),

    categories: (params, signal) => request(`/finance/expense-categories${query(params)}`, { signal }),
    createCategory: (body) => request('/finance/expense-categories', { method: 'POST', body }),
    updateCategory: (id, body) => request(`/finance/expense-categories/${id}`, { method: 'PATCH', body }),

    company: (signal) => request('/company-settings', { signal }),
    saveCompany: (body) => request('/company-settings', { method: 'PUT', body }),
};
