import i18n from '../../i18n';
import { tr } from '../../i18n';
// The one place the web app talks to the server. Used by every module (leads, users, authentication).
// Sessions live in an HttpOnly cookie that scripts can not read; the browser sends it automatically
// (credentials: 'include'). The CSRF token below is the only session-related value held in memory.

// VITE_API_URL may be the server origin (http://localhost:5000) or include the prefix (http://localhost:5000/api).
const API_ORIGIN = (import.meta.env.VITE_API_URL ?? 'http://localhost:5000').replace(/\/+$/, '');
const API_URL = API_ORIGIN.endsWith('/api') ? API_ORIGIN : `${API_ORIGIN}/api`;

// Fixed server messages have translations; anything else (messages with figures or names in them) is shown as sent.
const serverText = (message) => {
    const key = String(message).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    return key ? i18n.t(`errors:${key}`, { defaultValue: message }) : message;
};

export class ApiError extends Error {
    constructor(message, status, code) {
        super(serverText(message));
        this.name = 'ApiError';
        this.status = status;
        this.code = code;
    }
}

let csrfToken = null;
export const setCsrfToken = (token) => {
    csrfToken = token ?? null;
};

// Broadcast to the AuthProvider, which owns what happens next (redirect to sign-in, forced password change).
export const SESSION_ENDED_EVENT = 'cms:session-ended';
export const PASSWORD_CHANGE_EVENT = 'cms:password-change-required';
// The server refused something an administrator has turned off: the permission list in the app is out of date.
export const PERMISSION_REFUSED_EVENT = 'cms:permission-refused';
const SESSION_ENDED_CODES = new Set(['SESSION_INVALID', 'ACCOUNT_INACTIVE']);

export async function request(path, { method = 'GET', body, headers = {}, signal } = {}) {
    const finalHeaders = { Accept: 'application/json', ...headers };
    // FormData (file uploads) sets its own multipart Content-Type with the boundary; everything else is JSON.
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    if (body !== undefined && !isForm) finalHeaders['Content-Type'] = 'application/json';
    if (method !== 'GET' && csrfToken) finalHeaders['X-CSRF-Token'] = csrfToken;

    let response;
    try {
        response = await fetch(`${API_URL}${path}`, { method, headers: finalHeaders, body: body === undefined ? undefined : (isForm ? body : JSON.stringify(body)), credentials: 'include', signal });
    } catch (error) {
        if (error.name === 'AbortError') throw error;
        throw new ApiError(tr('common:more.teb377de3'), 0);
    }

    let data = null;
    try {
        data = await response.json();
    } catch {
        /* empty or non-JSON body */
    }
    if (!response.ok) {
        if (response.status === 401 && SESSION_ENDED_CODES.has(data?.code)) window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
        if (response.status === 403 && data?.code === 'PASSWORD_CHANGE_REQUIRED') window.dispatchEvent(new Event(PASSWORD_CHANGE_EVENT));
        if (response.status === 403 && data?.code === 'PERMISSION_REFUSED') window.dispatchEvent(new Event(PERMISSION_REFUSED_EVENT));
        throw new ApiError(data?.message ?? `Request failed (${response.status})`, response.status, data?.code);
    }
    return data;
}

export const query = (params = {}) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
    }
    const text = search.toString();
    return text ? `?${text}` : '';
};


/** Fetches a protected file (photo, document) with the session cookie and returns it as a Blob. */
export async function requestBlob(path, { signal } = {}) {
    let response;
    try {
        response = await fetch(`${API_URL}${path}`, { credentials: 'include', signal });
    } catch (error) {
        if (error.name === 'AbortError') throw error;
        throw new ApiError(tr('common:more.teb377de3'), 0);
    }
    if (!response.ok) {
        let data = null;
        try {
            data = await response.json();
        } catch {
            /* not JSON */
        }
        throw new ApiError(data?.message ?? `Request failed (${response.status})`, response.status, data?.code);
    }
    return response.blob();
}

/** Sends a JSON request and returns the file the server answers with: { blob, fileName, truncated }. Used by the audit export (POST). */
export async function requestFile(path, { method = 'POST', body, signal } = {}) {
    const headers = { Accept: '*/*' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;
    let response;
    try {
        response = await fetch(`${API_URL}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'include', signal });
    } catch (error) {
        if (error.name === 'AbortError') throw error;
        throw new ApiError(tr('common:more.teb377de3'), 0);
    }
    if (!response.ok) {
        let data = null;
        try {
            data = await response.json();
        } catch {
            /* not JSON */
        }
        throw new ApiError(data?.message ?? `Request failed (${response.status})`, response.status, data?.code);
    }
    const match = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '');
    return { blob: await response.blob(), fileName: match?.[1] ?? `audit-trail-${new Date().toISOString().slice(0, 10)}.xlsx`, truncated: response.headers.get('X-Export-Truncated') === 'true' };
}
