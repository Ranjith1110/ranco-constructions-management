import { query, request, requestBlob } from '../apiClient';

// Every call here acts on the signed-in person (My Attendance) or, for the review calls, on an administrator's session.
// The browser never sends a user id, a distance or a time for the person's own attendance.
export const attendanceApi = {
    today: (signal) => request('/attendance/me/today', { signal }),
    checkIn: (body, key) => request('/attendance/check-in', { method: 'POST', body, headers: { 'Idempotency-Key': key } }),
    checkOut: (body, key) => request('/attendance/check-out', { method: 'POST', body, headers: { 'Idempotency-Key': key } }),
    calendar: (month, signal) => request(`/attendance/me/calendar${query({ month })}`, { signal }),
    history: (params, signal) => request(`/attendance/me/history${query(params)}`, { signal }),
    exportHistory: (params) => requestBlob(`/attendance/me/history/export${query(params)}`),
    leave: (params, signal) => request(`/leave-requests/me${query(params)}`, { signal }),
    applyLeave: (body, key) => request('/leave-requests', { method: 'POST', body, headers: { 'Idempotency-Key': key } }),
    cancelLeave: (id) => request(`/leave-requests/${id}/cancel`, { method: 'POST', body: {} }),
    visits: (params, signal) => request(`/site-visit-requests/me${query(params)}`, { signal }),
    requestVisit: (body, key) => request('/site-visit-requests', { method: 'POST', body, headers: { 'Idempotency-Key': key } }),
    monitor: (params, signal) => request(`/staff-attendance/monitor${query(params)}`, { signal }),
    monitorDetail: (userId, date, signal) => request(`/staff-attendance/monitor/${userId}/${date}`, { signal }),
    myDay: (date, signal) => request(`/attendance/me/days/${date}`, { signal }),
    cancelVisit: (id) => request(`/site-visit-requests/${id}/cancel`, { method: 'POST', body: {} }),
};
