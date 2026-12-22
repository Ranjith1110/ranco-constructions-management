import { query, request } from '../apiClient';

export const assetApi = {
    list: (params, signal) => request(`/assets${query(params)}`, { signal }),
    get: (id, signal) => request(`/assets/${id}`, { signal }),
    create: (body) => request('/assets', { method: 'POST', body }),
    update: (id, body) => request(`/assets/${id}`, { method: 'PATCH', body }),
    deploy: (id, body) => request(`/assets/${id}/deploy`, { method: 'POST', body }),
    giveBack: (id, body) => request(`/assets/${id}/return`, { method: 'POST', body }),
    usage: (params, signal) => request(`/assets/usage${query(params)}`, { signal }),
    logUsage: (body, requestKey) => request('/assets/usage', { method: 'POST', body, headers: { 'Idempotency-Key': requestKey } }),
    updateUsage: (id, body) => request(`/assets/usage/${id}`, { method: 'PATCH', body }),
    reviewUsage: (id, decision, body = {}) => request(`/assets/usage/${id}/${decision}`, { method: 'POST', body }),
    maintenance: (params, signal) => request(`/assets/maintenance${query(params)}`, { signal }),
    createMaintenance: (body) => request('/assets/maintenance', { method: 'POST', body }),
    updateMaintenance: (id, body) => request(`/assets/maintenance/${id}`, { method: 'PATCH', body }),
    costs: (params, signal) => request(`/assets/costs${query(params)}`, { signal }),
    projectEquipment: (projectId, signal) => request(`/projects/${projectId}/equipment`, { signal }),
    postCosts: (projectId, body, requestKey) => request(`/projects/${projectId}/equipment/post-costs`, { method: 'POST', body, headers: { 'Idempotency-Key': requestKey } }),
};
