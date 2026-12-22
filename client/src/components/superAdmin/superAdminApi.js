import { query, request, requestBlob } from '../common/apiClient';

export const adminApi = {
    list: (params, signal) => request(`/super-admin/admins${query(params)}`, { signal }),
    get: (id, signal) => request(`/super-admin/admins/${id}`, { signal }),
    create: (body) => request('/super-admin/admins', { method: 'POST', body }),
    update: (id, body) => request(`/super-admin/admins/${id}`, { method: 'PATCH', body }),
    setStatus: (id, status) => request(`/super-admin/admins/${id}/status`, { method: 'PATCH', body: { status } }),
    resetPassword: (id, password) => request(`/super-admin/admins/${id}/reset-password`, { method: 'POST', body: { password } }),
};

export const matrixApi = {
    get: (companyId, signal) => request(`/permissions/matrix${query({ company_id: companyId })}`, { signal }),
    save: (companyId, changes) => request('/permissions/matrix', { method: 'PUT', body: { company_id: companyId, changes } }),
};

const branding = (id) => `/super-admin/companies/${id}/branding`;
export const companyApi = {
    list: (signal) => request('/super-admin/companies', { signal }),
    defaults: (signal) => request('/super-admin/branding-defaults', { signal }),
    create: (name) => request('/super-admin/companies', { method: 'POST', body: { name } }),
    branding: (id, signal) => request(branding(id), { signal }),
    logo: (id, signal) => requestBlob(`/super-admin/companies/${id}/logo`, { signal }),
    // Colours and any new logo are published together, so a company never sees half a change.
    save: (id, config, file) => {
        if (!file) return request(branding(id), { method: 'PUT', body: config });
        const form = new FormData();
        form.append('config', JSON.stringify(config));
        form.append('file', file);
        return request(branding(id), { method: 'PUT', body: form });
    },
    reset: (id, body) => request(`${branding(id)}/reset`, { method: 'POST', body }),
};
