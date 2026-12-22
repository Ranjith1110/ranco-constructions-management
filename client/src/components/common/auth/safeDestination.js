import { homePathForRole } from '../roleConfig';

// Where to send the user after signing in. Only an internal path inside the user's OWN workspace is honoured, so a
// crafted ?from= / state can not bounce anyone to another site or into a dashboard that is not theirs.
export const safeDestination = (from, role) => {
    const home = homePathForRole(role);
    if (!home) return '/login';
    if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//') || from.includes('\\')) return home;
    for (let i = 0; i < from.length; i += 1) if (from.charCodeAt(i) < 32) return home;
    const path = from.split(/[?#]/)[0];
    return path === home || path.startsWith(`${home}/`) ? from : home;
};
