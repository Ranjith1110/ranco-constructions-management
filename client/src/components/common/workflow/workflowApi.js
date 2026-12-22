import { query, request } from '../apiClient';

// Read-only client for /api/workflow. The server derives every figure from its registry; nothing here can change a permission.
export const workflowApi = {
    roles: (signal) => request('/workflow/roles', { signal }),
    summary: (signal) => request('/workflow/summary', { signal }),
    journey: (role, signal) => request(`/workflow/journey/${encodeURIComponent(role)}`, { signal }),
    matrix: (params, signal) => request(`/workflow/matrix${query(params)}`, { signal }),
};
