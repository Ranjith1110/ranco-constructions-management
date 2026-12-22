// Dashboard + notification requests. Everything the Command Center shows comes from these endpoints; there is no sample fallback.
import { request, query } from '../apiClient';

export const dashboardApi = {
    summary: (signal) => request('/dashboard', { signal }),
};

export const notificationApi = {
    list: (params, signal) => request(`/notifications${query(params)}`, { signal }),
    read: (id) => request(`/notifications/${id}/read`, { method: 'POST' }),
    readAll: () => request('/notifications/read-all', { method: 'POST' }),
    archive: (id) => request(`/notifications/${id}/archive`, { method: 'PATCH' }),
};
