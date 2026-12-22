import { query, request } from '../../common/apiClient';

export const userApi = {
    roles: (signal) => request('/roles', { signal }),
    statistics: (signal) => request('/users/statistics', { signal }),
    list: (params, signal) => request(`/users${query(params)}`, { signal }),
    get: (id, signal) => request(`/users/${id}`, { signal }),
    create: (body) => request('/users', { method: 'POST', body }),
    update: (id, body) => request(`/users/${id}`, { method: 'PATCH', body }),
    remove: (id) => request(`/users/${id}`, { method: 'DELETE' }),
    setStatus: (id, status) => request(`/users/${id}/status`, { method: 'PATCH', body: { status } }),
    setRole: (id, role) => request(`/users/${id}/role`, { method: 'PATCH', body: { role } }),
    resetPassword: (id, password) => request(`/users/${id}/reset-password`, { method: 'POST', body: password ? { password } : {} }),
};
