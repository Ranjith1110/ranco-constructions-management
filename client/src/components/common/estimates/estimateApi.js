// API client for Estimates, BOQ, templates and the project BOQ tracker. Requests, cookies and CSRF live in ../apiClient.js.
import { query, request, requestBlob } from '../apiClient';

const e = (id) => `/estimates/${id}`;
const post = (path, body, key) => request(path, { method: 'POST', body: body ?? {}, headers: key ? { 'Idempotency-Key': key } : {} });
const patch = (path, body) => request(path, { method: 'PATCH', body });
const del = (path) => request(path, { method: 'DELETE' });

export const estimateApi = {
    options: (signal) => request('/estimates/options', { signal }),
    list: (params, signal) => request(`/estimates${query(params)}`, { signal }),
    get: (id, signal) => request(e(id), { signal }),
    create: (body, key) => post('/estimates', body, key),
    update: (id, body) => patch(e(id), body),
    remove: (id) => del(e(id)),
    archive: (id, restore) => post(`${e(id)}/${restore ? 'restore' : 'archive'}`),
    action: (id, action, note) => post(`${e(id)}/actions/${action}`, { note }),
    convert: (id, body, key) => post(`${e(id)}/convert`, body, key),
    document: (id, signal) => request(`${e(id)}/document`, { signal }),
    pdf: (id) => requestBlob(`${e(id)}/pdf`),
    uploadDrawing: (id, file) => { const f = new FormData(); f.append('file', file); return request(`${e(id)}/drawings`, { method: 'POST', body: f }); },
    drawing: (id, aid) => requestBlob(`${e(id)}/drawings/${aid}`),
    removeDrawing: (id, aid) => del(`${e(id)}/drawings/${aid}`),

    categories: (all, signal) => request(`/estimates/categories${query({ all: all ? 1 : undefined })}`, { signal }),
    createCategory: (name) => post('/estimates/categories', { name }),
    updateCategory: (id, body) => patch(`/estimates/categories/${id}`, body),
    removeCategory: (id) => del(`/estimates/categories/${id}`),

    boq: (id, signal) => request(`${e(id)}/boq`, { signal }),
    createGroup: (id, body) => post(`${e(id)}/groups`, body),
    updateGroup: (id, gid, body) => patch(`${e(id)}/groups/${gid}`, body),
    removeGroup: (id, gid) => del(`${e(id)}/groups/${gid}`),
    createScope: (id, body) => post(`${e(id)}/scopes`, body),
    updateScope: (id, sid, body) => patch(`${e(id)}/scopes/${sid}`, body),
    removeScope: (id, sid) => del(`${e(id)}/scopes/${sid}`),
    createItem: (id, body) => post(`${e(id)}/items`, body),
    updateItem: (id, iid, body) => patch(`${e(id)}/items/${iid}`, body),
    removeItem: (id, iid) => del(`${e(id)}/items/${iid}`),
    duplicateItem: (id, iid) => post(`${e(id)}/items/${iid}/duplicate`),
    moveItem: (id, iid, direction) => post(`${e(id)}/items/${iid}/move`, { direction }),
    saveSchedule: (id, items) => request(`${e(id)}/payment-schedule`, { method: 'PUT', body: { items } }),
    proposeRevision: (id, body, key) => post(`${e(id)}/revisions`, body, key),
    decideRevision: (id, rid, decision, body) => post(`${e(id)}/revisions/${rid}/${decision}`, body),
    readiness: (id, signal) => request(`${e(id)}/readiness`, { signal }),
    bulkItems: (id, items, version) => request(`${e(id)}/items-bulk`, { method: 'PATCH', body: { items, version } }),
    saveAsTemplate: (id, body) => post(`${e(id)}/save-as-template`, body),

    templates: (params, signal) => request(`/estimates/templates${query(params)}`, { signal }),
    template: (id, signal) => request(`/estimates/templates/${id}`, { signal }),
    createTemplate: (body) => post('/estimates/templates', body),
    updateTemplate: (id, body) => patch(`/estimates/templates/${id}`, body),
    copyTemplate: (id) => post(`/estimates/templates/${id}/copy`),
    templateStatus: (id, status) => post(`/estimates/templates/${id}/${status}`),
    removeTemplate: (id) => del(`/estimates/templates/${id}`),
    exportTemplate: (id) => request(`/estimates/templates/${id}/export`),
    importTemplate: (body) => post('/estimates/templates/import', body),
    previewImport: (body) => post('/estimates/templates/import/preview', body),
    exportTemplateCsv: (id) => requestBlob(`/estimates/templates/${id}/export.csv`),

    tracker: (projectId, signal) => request(`/estimates/tracker/${projectId}`, { signal }),
};
