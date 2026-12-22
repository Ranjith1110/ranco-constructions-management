// API client for Field Operations. Attendance, workers and categories are the same server records the project Employees tab uses.
import { query, request } from '../apiClient';

export const fieldApi = {
    projects: (signal) => request('/field-operations/projects', { signal }),
    daily: (params, signal) => request(`/field-operations/attendance${query(params)}`, { signal }),
    mark: (body) => request('/field-operations/attendance', { method: 'PUT', body }),
    records: (params, signal) => request(`/field-operations/attendance/records${query(params)}`, { signal }),
    history: (params, signal) => request(`/field-operations/attendance/worker-history${query(params)}`, { signal }),
    register: (params, signal) => request(`/field-operations/labour-register${query(params)}`, { signal }),
    addLabour: (body, requestKey) => request('/field-operations/labour', { method: 'POST', body, headers: { 'Idempotency-Key': requestKey } }),
    updateLabour: (id, body) => request(`/field-operations/labour/${id}`, { method: 'PATCH', body }),
    categories: (signal) => request('/labour/categories', { signal }),
    createCategory: (body) => request('/labour/categories', { method: 'POST', body }),
    updateCategory: (id, body) => request(`/labour/categories/${id}`, { method: 'PATCH', body }),
    deleteCategory: (id) => request(`/labour/categories/${id}`, { method: 'DELETE' }),
};

export const STATUS = [
    { key: 'present', code: 'P', label: 'Present', tone: 'success' },
    { key: 'half', code: '½', label: 'Half Day', tone: 'warning' },
    { key: 'absent', code: 'A', label: 'Absent', tone: 'danger' },
    { key: 'leave', code: 'L', label: 'Leave', tone: 'info' },
];
export const statusOf = (key) => STATUS.find((s) => s.key === key);

export const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
export const showDate = (date) => (date ? new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
export const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
export const days = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
export const inr = (n) => (n === null || n === undefined ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n));
