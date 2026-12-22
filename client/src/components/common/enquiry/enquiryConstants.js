// The public enquiry form's project types. project_type is free text in Lead Management, so these are suggestions that
// match how existing leads describe their projects.
export const PROJECT_TYPES = ['Residential', 'Villa', 'Apartment', 'Commercial', 'Industrial', 'Renovation', 'Other'];

/** Absolute URL of the public form, built from the configured public frontend URL (falls back to the current origin). */
export const enquiryUrl = (linkKey) => {
    const base = (import.meta.env.VITE_PUBLIC_FRONTEND_URL || window.location.origin).replace(/\/+$/, '');
    return linkKey ? `${base}/enquiry?k=${encodeURIComponent(linkKey)}` : `${base}/enquiry`;
};
