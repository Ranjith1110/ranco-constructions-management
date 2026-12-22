const BLANK = { name: '', client_id: '', site_engineer_id: '', location: '', latitude: '', longitude: '', budget: '', planned_start: '', planned_end: '', status: 'Planning', description: '' };

export const toFormValues = (project) => (project ? {
    name: project.name ?? '', client_id: project.client_id ? String(project.client_id) : '', site_engineer_id: project.site_engineer_id ? String(project.site_engineer_id) : '',
    location: project.location ?? '', latitude: project.latitude ?? '', longitude: project.longitude ?? '', budget: project.budget ?? '',
    planned_start: project.planned_start ?? '', planned_end: project.planned_end ?? '', status: project.status ?? 'Planning', description: project.description ?? '',
} : BLANK);

/** Validates the form and returns { errors, body }. The server validates again; this only saves a round trip. */
export function validateProject(values) {
    const errors = {};
    if (!values.name.trim()) errors.name = 'Project name is required';
    else if (values.name.trim().length > 200) errors.name = 'Project name must be at most 200 characters';
    if (!values.client_id) errors.client_id = 'Select a client';
    if (values.budget !== '' && (!Number.isFinite(Number(values.budget)) || Number(values.budget) < 0)) errors.budget = 'Budget must be zero or more';
    if (values.budget !== '' && Math.round(Number(values.budget) * 100) / 100 !== Number(values.budget)) errors.budget = 'Budget can have at most two decimals';
    if (values.planned_start && values.planned_end && values.planned_end < values.planned_start) errors.planned_end = 'Planned end cannot be before the start';
    const body = {
        name: values.name.trim(), client_id: Number(values.client_id) || undefined, site_engineer_id: values.site_engineer_id ? Number(values.site_engineer_id) : null,
        location: values.location.trim() || null, latitude: values.latitude === '' ? null : Number(values.latitude), longitude: values.longitude === '' ? null : Number(values.longitude),
        budget: values.budget === '' ? 0 : Number(values.budget), planned_start: values.planned_start || null, planned_end: values.planned_end || null,
        status: values.status, description: values.description.trim() || null,
    };
    return { errors, body };
}

