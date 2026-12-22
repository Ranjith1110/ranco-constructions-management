// API client for company-level Finance, GST and Payroll. Every figure comes from the server.
import { query, request, requestBlob } from '../apiClient';

const keyed = (key) => (key ? { 'Idempotency-Key': key } : {});

export const companyFinanceApi = {
    overview: (params, signal) => request(`/finance/overview${query(params)}`, { signal }),
    trends: (params, signal) => request(`/finance/trends${query(params)}`, { signal }),
    overdue: (params, signal) => request(`/finance/overdue-invoices${query(params)}`, { signal }),
    balanceSheet: (params, signal) => request(`/finance/balance-sheet${query(params)}`, { signal }),
    balanceSheetExport: (kind, params) => requestBlob(`/finance/balance-sheet/export.${kind}${query(params)}`),
    gst: (params, signal) => request(`/finance/gst-report${query(params)}`, { signal }),
    gstExport: (kind, params) => requestBlob(`/finance/gst-report/export.${kind}${query(params)}`),
    reconciliation: (signal) => request('/finance/reconciliation', { signal }),
    projects: (signal) => request('/finance/projects', { signal }),

    prerequisites: (signal) => request('/payroll/prerequisites', { signal }),
    staff: (signal) => request('/payroll/staff', { signal }),
    setSalary: (userId, body) => request(`/payroll/staff/${userId}/salary`, { method: 'PUT', body }),
    runs: (params, signal) => request(`/payroll/runs${query(params)}`, { signal }),
    run: (id, signal) => request(`/payroll/runs/${id}`, { signal }),
    createRun: (body, key) => request('/payroll/runs', { method: 'POST', body, headers: keyed(key) }),
    runAction: (id, action, body = {}) => request(`/payroll/runs/${id}/${action}`, { method: 'POST', body }),
    updateLine: (id, body) => request(`/payroll/lines/${id}`, { method: 'PATCH', body }),
    payLine: (id, body, key) => request(`/payroll/lines/${id}/pay`, { method: 'POST', body, headers: keyed(key) }),
    advances: (params, signal) => request(`/payroll/advances${query(params)}`, { signal }),
    createAdvance: (body, key) => request('/payroll/advances', { method: 'POST', body, headers: keyed(key) }),
};
