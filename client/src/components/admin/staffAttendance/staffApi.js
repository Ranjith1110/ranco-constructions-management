import { query, request } from '../../common/apiClient';

export const staffApi = {
    overview: (month, signal) => request(`/staff-attendance/overview${query({ month })}`, { signal }),
    day: (userId, date, signal) => request(`/staff-attendance/users/${userId}/days/${date}`, { signal }),
    correct: (body) => request('/staff-attendance/corrections', { method: 'POST', body }),
    policy: (signal) => request('/staff-attendance/policy', { signal }),
    setWeeklyOffs: (weekly_off_days) => request('/staff-attendance/policy/weekly-offs', { method: 'PUT', body: { weekly_off_days } }),
    addHoliday: (body) => request('/staff-attendance/holidays', { method: 'POST', body }),
    removeHoliday: (id) => request(`/staff-attendance/holidays/${id}`, { method: 'DELETE' }),
    leaves: (params, signal) => request(`/leave-requests${query(params)}`, { signal }),
    reviewLeave: (id, body) => request(`/leave-requests/${id}/review`, { method: 'POST', body }),
    visits: (params, signal) => request(`/site-visit-requests${query(params)}`, { signal }),
    reviewVisit: (id, body) => request(`/site-visit-requests/${id}/review`, { method: 'POST', body }),
};
