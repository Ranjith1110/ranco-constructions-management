import { HttpError } from '../utils/httpError.js';
import { ACCESS, ACCESS_LABELS, MODULES, REGISTRY, ROLES, ROLE_DESCRIPTIONS, ROLE_LABELS, ROLE_WORKSPACE, classify as baseClassify } from '../config/workflowRegistry.js';
import { isRefused, permissionFor } from '../config/permissionCatalog.js';
import pool from '../config/db.js';

// Read-only view over config/workflowRegistry.js. It computes, never decides: nothing here is consulted when a request is authorised.

const ACCESS_KEYS = Object.values(ACCESS);
const emptyCounts = () => Object.fromEntries([['total', 0], ...ACCESS_KEYS.map((k) => [k, 0])]);
const tally = (counts, access) => { counts.total += 1; counts[access] += 1; };

const REASONS = {
    allowed: 'The server permits this role to perform the action.',
    limited: 'The server permits it, but only inside a restricted scope.',
    empty: 'The endpoint succeeds but returns no eligible records for this role.',
    refused: 'The server rejects this role (HTTP 403).',
    not_implemented: 'The feature does not exist on the server yet, so no access decision exists.',
    unverified: 'Not confirmed from the server code; do not rely on it.',
};

// Restrictions an administrator has placed on whole roles. Per-person restrictions are not shown here: this is the role view.
export async function roleRestrictions() {
    const { rows } = await pool.query('SELECT role, permission_key FROM permission_restrictions WHERE role IS NOT NULL');
    const map = {};
    for (const r of rows) (map[r.role] ??= new Set()).add(r.permission_key);
    return map;
}

function classify(action, role, restricted = {}) {
    const base = baseClassify(action, role);
    if (!action.method || ![ACCESS.ALLOWED, ACCESS.LIMITED].includes(base.access)) return base;
    const path = action.path.replace(/^\/api/, '').replace(/:\w+|\{\w+\}/g, '1');
    return isRefused(restricted[role], permissionFor(action.method, path)) ? { access: ACCESS.REFUSED, scope: 'Turned off by an administrator in Role access' } : base;
}

function describe(action, role, restricted) {
    const { access, scope } = classify(action, role, restricted);
    return {
        id: action.id,
        module: action.module,
        label: action.label,
        method: action.method,
        api: action.path,
        screen: action.screen ?? null,
        implementation: action.status,
        access,
        access_label: ACCESS_LABELS[access],
        scope: access === ACCESS.LIMITED || access === ACCESS.UNVERIFIED ? scope : null,
        reason: action.note && access !== ACCESS.REFUSED ? action.note : REASONS[access],
    };
}

export function roleKey(value) {
    const role = String(value ?? '').trim().toLowerCase().replace(/-/g, '_');
    if (!ROLES.includes(role)) throw new HttpError(400, `Unknown role. Use one of: ${ROLES.join(', ')}`);
    return role;
}

export const moduleName = (key) => MODULES.find((m) => m.key === key)?.name ?? key;

function moduleList() {
    return MODULES.map((m) => ({ ...m, action_count: REGISTRY.filter((a) => a.module === m.key).length })).filter((m) => m.action_count > 0 || m.key === 'dashboard');
}

function countFor(role, restricted) {
    const counts = emptyCounts();
    for (const a of REGISTRY) tally(counts, classify(a, role, restricted).access);
    return counts;
}

export function listRoles(restricted) {
    return ROLES.map((role) => ({ key: role, label: ROLE_LABELS[role], workspace: ROLE_WORKSPACE[role], description: ROLE_DESCRIPTIONS[role], counts: countFor(role, restricted) }));
}

export function listModules() {
    return moduleList();
}

export function summary(restricted) {
    const perRole = Object.fromEntries(ROLES.map((r) => [r, countFor(r, restricted)]));
    const totals = emptyCounts();
    for (const r of ROLES) for (const k of Object.keys(totals)) totals[k] += perRole[r][k];
    return {
        action_count: REGISTRY.length,
        role_count: ROLES.length,
        module_count: moduleList().length,
        implemented_action_count: REGISTRY.filter((a) => a.status === 'implemented').length,
        not_implemented_action_count: REGISTRY.filter((a) => a.status === 'not_implemented').length,
        unverified_action_count: REGISTRY.filter((a) => a.unverified).length,
        restricted_action_count: REGISTRY.filter((a) => ROLES.some((r) => [ACCESS.REFUSED, ACCESS.LIMITED].includes(classify(a, r, restricted).access))).length,
        totals,
        by_role: perRole,
    };
}

/** Journey: Start -> Login -> Dashboard -> one step per module that has actions for the role -> Logout -> End. */
export function journey(roleInput, restricted) {
    const role = roleKey(roleInput);
    const base = `/${ROLE_WORKSPACE[role]}`;
    const actions = REGISTRY.map((a) => describe(a, role, restricted));
    const stepCounts = (list) => {
        const c = emptyCounts();
        for (const a of list) tally(c, a.access);
        return c;
    };
    const steps = [];
    // `number` numbers the operational steps (Start and End are not numbered).
    const push = (key, title, kind, route, description, list) => steps.push({ key, title, kind, number: ['start', 'end'].includes(kind) ? null : steps.filter((s) => s.number).length + 1, route, description, actions: list, counts: stepCounts(list) });

    push('start', 'Start', 'start', null, 'The user opens the application.', []);
    push('login', 'Sign in', 'login', '/login', 'Sign in with an account created by an administrator.', actions.filter((a) => a.module === 'auth' && a.label === 'Sign in'));
    push('dashboard', 'Dashboard', 'dashboard', base, 'Landing page of the workspace.', actions.filter((a) => a.module === 'dashboard'));
    for (const m of MODULES) {
        if (['auth', 'dashboard'].includes(m.key)) continue;
        const list = actions.filter((a) => a.module === m.key);
        if (!list.length) continue;
        const reachable = list.some((a) => [ACCESS.ALLOWED, ACCESS.LIMITED, ACCESS.EMPTY].includes(a.access));
        push(m.key, m.name, 'module', m.screen ? `${base}${m.screen}` : null, m.description, list.map((a) => ({ ...a, step_reachable: reachable })));
    }
    push('logout', 'Sign out', 'logout', null, 'End the session.', actions.filter((a) => a.module === 'auth' && a.label === 'Sign out'));
    push('end', 'End', 'end', null, 'The session is closed.', []);
    return { role: { key: role, label: ROLE_LABELS[role], workspace: ROLE_WORKSPACE[role], description: ROLE_DESCRIPTIONS[role] }, counts: countFor(role, restricted), steps };
}

const truthy = (v) => v === true || v === 'true' || v === '1';

/** Rows = actions, with one cell per role. Filters are server-side; counts always describe the rows returned. */
export function matrix(query = {}, restricted = {}) {
    const q = String(query.search ?? '').trim().toLowerCase();
    const moduleFilter = query.module ? String(query.module) : null;
    if (moduleFilter && !MODULES.some((m) => m.key === moduleFilter)) throw new HttpError(400, 'Unknown module');
    const roleFilter = query.role ? roleKey(query.role) : null;
    const accessFilter = query.access ? String(query.access) : null;
    if (accessFilter && !ACCESS_KEYS.includes(accessFilter)) throw new HttpError(400, `Unknown access status. Use one of: ${ACCESS_KEYS.join(', ')}`);
    const roles = roleFilter ? [roleFilter] : ROLES;

    let rows = REGISTRY.map((a) => ({
        id: a.id, module: a.module, module_name: moduleName(a.module), label: a.label, method: a.method, api: a.path, screen: a.screen ?? null,
        implementation: a.status, note: a.note ?? null,
        cells: Object.fromEntries(roles.map((r) => { const c = classify(a, r, restricted); return [r, { access: c.access, scope: c.scope }]; })),
    }));
    if (moduleFilter) rows = rows.filter((r) => r.module === moduleFilter);
    if (q) rows = rows.filter((r) => `${r.label} ${r.module_name} ${r.api ?? ''}`.toLowerCase().includes(q));
    if (accessFilter) rows = rows.filter((r) => Object.values(r.cells).some((c) => c.access === accessFilter));
    if (truthy(query.implemented_only)) rows = rows.filter((r) => r.implementation === 'implemented');
    if (truthy(query.missing_only)) rows = rows.filter((r) => r.implementation === 'not_implemented');
    if (truthy(query.unverified_only)) rows = rows.filter((r) => Object.values(r.cells).some((c) => c.access === ACCESS.UNVERIFIED));
    if (truthy(query.restricted_only)) rows = rows.filter((r) => Object.values(r.cells).some((c) => [ACCESS.LIMITED, ACCESS.REFUSED].includes(c.access)));

    const counts = emptyCounts();
    for (const r of rows) for (const c of Object.values(r.cells)) tally(counts, c.access);
    const groups = [];
    for (const r of rows) {
        let g = groups.find((x) => x.module === r.module);
        if (!g) { g = { module: r.module, name: r.module_name, rows: [] }; groups.push(g); }
        g.rows.push(r);
    }
    return {
        roles: roles.map((r) => ({ key: r, label: ROLE_LABELS[r] })),
        legend: ACCESS_KEYS.map((k) => ({ key: k, label: ACCESS_LABELS[k] })),
        groups,
        action_count: rows.length,
        counts,
    };
}
