import { request } from '../apiClient';

export const authApi = {
    login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password } }),
    me: (signal) => request('/auth/me', { signal }),
    logout: () => request('/auth/logout', { method: 'POST' }),
    changePassword: (current_password, new_password) => request('/auth/change-password', { method: 'POST', body: { current_password, new_password } }),
};
