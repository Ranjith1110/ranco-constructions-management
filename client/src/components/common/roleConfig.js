import { FiActivity, FiBarChart2, FiBox, FiBriefcase, FiClock, FiDroplet, FiFileText, FiGlobe, FiGrid, FiHardDrive, FiMail, FiSettings, FiShield, FiTarget, FiTruck, FiUser, FiUsers } from 'react-icons/fi';
import { tr } from '../../i18n';

// Single source of truth for everything that differs between the role workspaces:
// base URL, sidebar entries and how "back / cancel" actions behave. Who is signed in (name, role) is never
// configured here: it comes from the server through the AuthProvider.
//
// navigation entries are [label, icon, path relative to basePath]; bottomNavigation lists the
// relative paths pinned to the mobile and tablet bottom bar.
// exitBehavior: 'back' returns to the previous screen, 'replace' goes to the parent list page.
// financeRoutes: where the finance screen sends 'Add Income' / 'Add Expense' (paths differ per role).
// capabilities: boolean flags for actions a role's screens show or hide.
// persona / projectPersona: optional {title} shown in screen headers (see RolePersona.jsx); the name is the signed-in user's.
// persona applies to every shared screen; projectPersona only to the project screens.
const SITE_ENGINEER_PERSONA = { get title() { return tr('common:shared.siteEngineer'); } };

// UI actions a role's screens offer. Roles that don't use a screen simply never read its flag.
const FULL_CAPABILITIES = { addClient: true, deleteClient: false, assetCosts: true, createProject: true, editProject: true, fieldCategories: true, leadNameLinks: false };
// Only an admin can delete a client (the server enforces it too).
const ADMIN_CAPABILITIES = { ...FULL_CAPABILITIES, deleteClient: true };
const SITE_ENGINEER_CAPABILITIES = { ...FULL_CAPABILITIES, addClient: false, assetCosts: false, createProject: false, editProject: false, fieldCategories: false };
const LINKED_LEADS_CAPABILITIES = { ...FULL_CAPABILITIES, leadNameLinks: true };
// Accountant and Procurement Officer can view clients but not add or edit them (the server enforces the same rule).
const READ_ONLY_CLIENTS_CAPABILITIES = { ...LINKED_LEADS_CAPABILITIES, addClient: false };

export const ROLES = {
    // Platform administration only: no business modules.
    'super-admin': {
        basePath: '/super-admin',
        user: {},
        navigation: [
            ['Admin Management', FiUsers, ''],
            ['All Roles Matrix', FiShield, '/roles-matrix'],
            ['Company Branding', FiDroplet, '/palette'],
            ['Language Management', FiGlobe, '/languages'],
        ],
        bottomNavigation: ['', '/roles-matrix', '/palette'],
        exitBehavior: 'back',
        capabilities: {},
    },
    'admin': {
        basePath: '/admin',
        user: { searchPlaceholder: 'Search projects, clients…' },
        navigation: [
            ['Dashboard', FiGrid, ''],
            ['Leads', FiTarget, '/leads'],
            ['Projects', FiBriefcase, '/projects'],
            ['Client', FiUsers, '/clients'],
            ['Vendors', FiTruck, '/vendors'],
            ['Estimates', FiFileText, '/estimates'],
            ['Field Operations', FiActivity, '/field-operations'],
            ['Finance', FiBarChart2, '/finance'],
            ['Inventory', FiBox, '/inventory'],
            ['Assets', FiHardDrive, '/assets'],
            ['Users', FiUser, '/users'],
            ['Staff Attendance', FiClock, '/staff-attendance'],
            ['Audit Trail', FiShield, '/audit-trail'],
            ['Company Settings', FiSettings, '/company-settings'],
        ],
        bottomNavigation: ['', '/projects', '/inventory', '/finance'],
        exitBehavior: 'back',
        capabilities: ADMIN_CAPABILITIES,
        financeRoutes: { addIncome: '/finance/income/add', addExpense: '/finance/expense/add' },
    },
    'project-manager': {
        basePath: '/project-manager',
        user: { searchPlaceholder: 'Search projects, clients…' },
        navigation: [
            ['Dashboard', FiGrid, ''],
            ['Leads', FiTarget, '/leads'],
            ['Projects', FiBriefcase, '/projects'],
            ['Client', FiUsers, '/clients'],
            ['Vendors', FiTruck, '/vendors'],
            ['Estimates', FiFileText, '/estimates'],
            ['Field Operations', FiActivity, '/field-operations'],
            ['Finance', FiBarChart2, '/finance'],
            ['Inventory', FiBox, '/inventory'],
            ['Assets', FiHardDrive, '/assets'],
            ['My Attendance', FiUser, '/my-attendance'],
        ],
        bottomNavigation: ['', '/projects', '/field-operations', '/my-attendance'],
        exitBehavior: 'back',
        capabilities: FULL_CAPABILITIES,
        financeRoutes: { addIncome: '/finance/add-income', addExpense: '/finance/add-expense' },
        projectPersona: { get title() { return tr('common:roleConfig.projectManager'); } },
    },
    'site-engineer': {
        basePath: '/site-engineer',
        user: { searchPlaceholder: 'Search projects...' },
        navigation: [
            ['Dashboard', FiGrid, ''],
            ['Leads', FiTarget, '/leads'],
            ['Projects', FiBriefcase, '/projects'],
            ['Client', FiUsers, '/clients'],
            ['Vendors', FiTruck, '/vendors'],
            ['Estimates', FiFileText, '/estimates'],
            ['Field Operations', FiActivity, '/field-operations'],
            ['Inventory', FiBox, '/inventory'],
            ['Assets', FiHardDrive, '/assets'],
            ['My Attendance', FiClock, '/my-attendance'],
        ],
        bottomNavigation: ['', '/projects', '/field-operations', '/my-attendance'],
        exitBehavior: 'back',
        capabilities: SITE_ENGINEER_CAPABILITIES,
        persona: SITE_ENGINEER_PERSONA,
        projectPersona: SITE_ENGINEER_PERSONA,
    },
    'accountant': {
        basePath: '/accountant',
        user: { searchPlaceholder: 'Search...' },
        navigation: [
            ['Dashboard', FiGrid, ''],
            ['Leads', FiTarget, '/leads'],
            ['Projects', FiBriefcase, '/projects'],
            ['Client', FiUsers, '/clients'],
            ['Estimates', FiFileText, '/estimates'],
            ['Finance', FiBarChart2, '/finance'],
            ['Inventory', FiBox, '/inventory'],
            ['Assets', FiHardDrive, '/assets'],
            ['My Attendance', FiClock, '/my-attendance'],
        ],
        bottomNavigation: ['', '/projects', '/estimates', '/inventory'],
        exitBehavior: 'replace',
        capabilities: READ_ONLY_CLIENTS_CAPABILITIES,
        financeRoutes: { addIncome: '/finance/add-income', addExpense: '/finance/add-expense' },
    },
    'procurement-officer': {
        basePath: '/procurement-officer',
        user: { searchPlaceholder: 'Search vendors...' },
        navigation: [
            ['Dashboard', FiGrid, ''],
            ['Leads', FiTarget, '/leads'],
            ['Projects', FiBriefcase, '/projects'],
            ['Vendors', FiTruck, '/vendors'],
            ['Estimates', FiFileText, '/estimates'],
            ['Inventory', FiBox, '/inventory'],
            ['Assets', FiHardDrive, '/assets'],
            ['My Attendance', FiClock, '/my-attendance'],
        ],
        bottomNavigation: ['', '/vendors', '/inventory', '/estimates'],
        exitBehavior: 'replace',
        capabilities: READ_ONLY_CLIENTS_CAPABILITIES,
    },
    'client': {
        basePath: '/client',
        user: { searchPlaceholder: 'Search...' },
        navigation: [
            ['Dashboard', FiGrid, ''],
            ['Projects', FiBriefcase, '/projects'],
            ['Field Operations', FiActivity, '/field-operations'],
        ],
        bottomNavigation: ['', '/projects', '/field-operations'],
        exitBehavior: 'replace',
        capabilities: FULL_CAPABILITIES,
    },
    'vendor': {
        basePath: '/vendor',
        user: { searchPlaceholder: 'Search...' },
        navigation: [
            ['Dashboard', FiGrid, ''],
            ['Bid Invitations', FiMail, '/bid-invitations'],
        ],
        bottomNavigation: ['', '/bid-invitations'],
        exitBehavior: 'back',
        capabilities: FULL_CAPABILITIES,
    },
};

// Navigation entries keep their English name as identity; only what is displayed is translated.
export const navLabel = (name) => tr(`common:nav.${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, { defaultValue: name });

const resolve = (basePath, relativePaths) => relativePaths.map((path) => basePath + path);

// Shape consumed by the shared sidebar: { name, icon, path } items and absolute bottom-bar paths.
export const getSidebarProps = ({ basePath, navigation, bottomNavigation }) => ({
    items: navigation.map(([name, icon, path]) => ({ name, icon, path: basePath + path })),
    primary: resolve(basePath, bottomNavigation),
});

// The seven supported roles. `value` is what the server stores (users.role); `workspace` is the key of the
// workspace above and the first URL segment. This is the single mapping between the two, used by login redirection,
// route protection, the shell and the user forms.
export const ROLE_OPTIONS = Object.freeze([
    { value: 'super_admin', get label() { return tr('common:roleConfig.superAdmin'); }, workspace: 'super-admin' },
    { value: 'admin', get label() { return tr('common:roleConfig.admin'); }, workspace: 'admin' },
    { value: 'project_manager', get label() { return tr('common:roleConfig.projectManager'); }, workspace: 'project-manager' },
    { value: 'site_engineer', get label() { return tr('common:shared.siteEngineer'); }, workspace: 'site-engineer' },
    { value: 'accountant', get label() { return tr('common:roleConfig.accountant'); }, workspace: 'accountant' },
    { value: 'procurement_officer', get label() { return tr('common:roleConfig.procurementOfficer'); }, workspace: 'procurement-officer' },
    { value: 'client', get label() { return tr('common:shared.client'); }, workspace: 'client' },
    { value: 'vendor', get label() { return tr('common:shared.vendor'); }, workspace: 'vendor' },
]);

/** Roles that appear in the administrator's user list. */
export const STAFF_ROLE_OPTIONS = Object.freeze(ROLE_OPTIONS.filter((option) => option.value !== 'super_admin'));
/** Roles an administrator may give out. Administrator accounts are managed by the Super Admin. */
export const ASSIGNABLE_ROLE_OPTIONS = Object.freeze(STAFF_ROLE_OPTIONS.filter((option) => option.value !== 'admin'));

const optionFor = (role) => ROLE_OPTIONS.find((option) => option.value === role);

export const roleLabel = (role) => optionFor(role)?.label ?? tr('common:roleConfig.unknownRole');
export const workspaceForRole = (role) => optionFor(role)?.workspace ?? null;
export const homePathForRole = (role) => {
    const workspace = workspaceForRole(role);
    return workspace ? ROLES[workspace].basePath : null;
};
