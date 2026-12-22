// Company Settings requests. Every value shown on the page comes from these endpoints.
import { query, request, requestBlob } from '../../common/apiClient';

const sites = (id) => `/projects/${id}/site-location`;

export const companyApi = {
    get: (signal) => request('/company-settings', { signal }),
    save: (body) => request('/company-settings', { method: 'PATCH', body }),
    logo: (signal) => requestBlob('/company-settings/logo', { signal }),
    uploadLogo: (file) => { const form = new FormData(); form.append('file', file); return request('/company-settings/logo', { method: 'POST', body: form }); },
    removeLogo: () => request('/company-settings/logo', { method: 'DELETE' }),
    office: (signal) => request('/company-settings/office-location', { signal }),
    saveOffice: (body) => request('/company-settings/office-location', { method: 'PUT', body }),
    setOfficeStatus: (body) => request('/company-settings/office-location/status', { method: 'PATCH', body }),
    sites: (params, signal) => request(`/company-settings/project-sites${query(params)}`, { signal }),
    site: (id, signal) => request(sites(id), { signal }),
    saveSite: (id, body) => request(sites(id), { method: 'PUT', body }),
    setSiteStatus: (id, body) => request(`${sites(id)}/status`, { method: 'PATCH', body }),
    clearSite: (id) => request(sites(id), { method: 'DELETE' }),
};
