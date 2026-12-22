import { query, request } from '../apiClient';

// Read-only client for /api/workflow. The server derives every figure from its registry; nothing here can change a permission.
export const workflowApi = {
    roles: (params, signal) => request(`/workflow/roles${query(params)}`, { signal }),
    summary: (signal) => request('/workflow/summary', { signal }),
    journey: (role, params, signal) => request(`/workflow/journey/${encodeURIComponent(role)}${query(params)}`, { signal }),
    matrix: (params, signal) => request(`/workflow/matrix${query(params)}`, { signal }),
};
