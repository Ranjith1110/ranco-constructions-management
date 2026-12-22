import { query, request } from '../apiClient';

export const searchApi = {
    search: (params, signal) => request(`/search${query(params)}`, { signal }),
    history: (signal) => request('/search/history', { signal }),
    remember: (body) => request('/search/history', { method: 'POST', body }),
    forget: (id) => request(`/search/history/${id}`, { method: 'DELETE' }),
    clear: () => request('/search/history', { method: 'DELETE' }),
};
