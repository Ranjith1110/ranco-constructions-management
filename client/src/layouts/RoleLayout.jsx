import { useMemo } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../components/common/auth/useAuth';
import { ROLES, getSidebarProps, roleLabel } from '../components/common/roleConfig';
import { RoleContext } from '../components/common/roleContext';
import WorkspaceNavbar from '../components/common/WorkspaceNavbar';
import WorkspaceSidebar from '../components/common/WorkspaceSidebar';
import PermissionProvider from '../components/common/permissions/PermissionProvider';
import { usePermissions } from '../components/common/permissions/permissionContext';
import { permissionForScreen, restrictWorkspace } from '../components/common/permissions/permissionRules';
import WorkspaceLayout from './WorkspaceLayout';
import { tr, useLanguage } from '../i18n';

const RESTRICTABLE = ['admin', 'project_manager', 'site_engineer', 'accountant', 'procurement_officer'];

const NoAccess = ({ home }) => {
    useLanguage();
    return (
    <div className="cms-panel mx-auto mt-6 max-w-md p-6 text-center">
        <h1 className="text-lg font-bold text-(--cms-ink)">{tr('common:RoleLayout.youDoNotHaveAccess')}</h1>
        <p className="mt-2 text-[13px] text-(--cms-muted)">{tr('common:RoleLayout.askYourSystemAdministratorIf')}</p>
        <Link to={home} className="cms-button mt-4 inline-flex" data-variant="secondary">{tr('common:RoleLayout.goToDashboard')}</Link>
    </div>
);
};

// A company without access to business data gets user management (administrators) and its own branding, nothing else.
// The server refuses the rest; this only keeps the screens in step with it.
const brandingOnly = (config) => ({
    ...config,
    navigation: config.navigation.filter(([, , path]) => path === '/users'),
    bottomNavigation: config.bottomNavigation.filter((path) => path === '/users'),
});

const NoCompanyData = ({ company, users }) => {
    useLanguage();
    return (
    <div className="cms-panel mx-auto mt-6 max-w-md p-6 text-center">
        <h1 className="text-lg font-bold text-(--cms-ink)">{company ?? tr('common:RoleLayout.yourCompany')}</h1>
        <p className="mt-2 text-[13px] text-(--cms-muted)">{tr('common:RoleLayout.businessModulesAreNotYet')}</p>
        {users && <Link to={users} className="cms-button mt-4 inline-flex" data-variant="secondary">{tr('common:RoleLayout.manageUsers')}</Link>}
    </div>
);
};

const Workspace = ({ role }) => {
    useLanguage();
    const { user } = useAuth();
    const { can } = usePermissions();
    const { pathname } = useLocation();
    const limited = user.business_access === false;
    const config = useMemo(() => {
        const allowed = restrictWorkspace(ROLES[role], can);
        return limited ? brandingOnly(allowed) : allowed;
    }, [role, can, limited]);
    const screen = pathname.slice(config.basePath.length);
    const key = permissionForScreen(screen);
    const usersPath = config.navigation.some(([, , path]) => path === '/users') ? `${config.basePath}/users` : null;
    let blocked = key && !can(key) ? <NoAccess home={config.basePath} /> : null;
    if (limited && !/^\/users(\/|$)/.test(screen)) blocked = <NoCompanyData company={user.company_name} users={usersPath} />;

    return (
        <RoleContext.Provider value={config}>
            <WorkspaceLayout
                sidebar={<WorkspaceSidebar {...getSidebarProps(config)} />}
                navbar={<WorkspaceNavbar name={user.name} role={roleLabel(user.role)} email={user.email} />}
                blocked={blocked}
            />
        </RoleContext.Provider>
    );
};

// Rendered only inside ProtectedRoute, so a signed-in user whose role owns this workspace is always present.
const RoleLayout = ({ role }) => {
    useLanguage();
    const { user } = useAuth();
    return (
        <PermissionProvider userId={user.id} enabled={RESTRICTABLE.includes(user.role)}>
            <Workspace role={role} />
        </PermissionProvider>
    );
};

export default RoleLayout;
