// Which permission a screen needs, by its path under the workspace. First match wins.
const ROUTES = [
    [/^leads\/add$/, 'leads.create'], [/^leads\/[^/]+\/edit$/, 'leads.edit'], [/^leads(\/|$)/, 'leads.view'],
    [/^projects\/add$/, 'projects.create'], [/^projects\/[^/]+\/edit$/, 'projects.edit'], [/^projects\/[^/]+\/finance$/, 'finance.view'],
    [/^projects\/[^/]+\/procurement$/, 'procurement.view'], [/^projects(\/|$)/, 'projects.view'],
    [/^clients\/add$/, 'clients.create'], [/^clients\/[^/]+\/edit$/, 'clients.edit'], [/^clients(\/|$)/, 'clients.view'],
    [/^finance\/(income\/add|add-income)$/, 'finance.record_income'], [/^finance\/(expense\/add|add-expense)$/, 'finance.record_expense'],
    [/^finance\/payroll$/, null], [/^finance(\/|$)/, 'finance.view'],
    [/^vendors\/(add|products\/add)$/, 'vendors.manage'], [/^(vendors|procurement)(\/|$)/, 'vendors.view'],
    [/^estimates\/(create|library)/, 'estimates.manage'], [/^estimates(\/|$)/, 'estimates.view'],
    [/^field-operations(\/|$)/, 'labour.view'], [/^inventory(\/|$)/, 'inventory.view'], [/^assets(\/|$)/, 'assets.view'],
    [/^company-settings(\/|$)/, 'company.view'],
];

export const permissionForScreen = (relativePath) => {
    const clean = relativePath.replace(/^\/+|\/+$/g, '');
    return ROUTES.find(([pattern]) => pattern.test(clean))?.[1] ?? null;
};

/** The workspace configuration with refused screens and actions taken out. */
export function restrictWorkspace(config, can) {
    const open = (path) => { const key = permissionForScreen(path); return !key || can(key); };
    const caps = config.capabilities;
    return {
        ...config,
        navigation: config.navigation.filter(([, , path]) => open(path) && (path !== '/staff-attendance' || config.basePath === '/admin' || can('attendance.monitor'))),
        bottomNavigation: config.bottomNavigation.filter(open),
        capabilities: {
            ...caps,
            addClient: caps.addClient && can('clients.create'),
            assetCosts: caps.assetCosts && can('finance.view'),
            createProject: caps.createProject && can('projects.create'),
            editProject: caps.editProject && can('projects.edit'),
            fieldCategories: caps.fieldCategories && can('labour.manage'),
        },
    };
}
