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

const RESTRICTABLE = ['admin', 'project_manager', 'site_engineer', 'accountant', 'procurement_officer'];

const NoAccess = ({ home }) => (
    <div className="cms-panel mx-auto mt-6 max-w-md p-6 text-center">
        <h1 className="text-lg font-bold text-(--cms-ink)">You do not have access to this page</h1>
        <p className="mt-2 text-[13px] text-(--cms-muted)">Ask your system administrator if you need it.</p>
        <Link to={home} className="cms-button mt-4 inline-flex" data-variant="secondary">Go to Dashboard</Link>
    </div>
);

// A company without access to business data gets user management (administrators) and its own branding, nothing else.
// The server refuses the rest; this only keeps the screens in step with it.
const brandingOnly = (config) => ({
    ...config,
    navigation: config.navigation.filter(([, , path]) => path === '/users'),
    bottomNavigation: config.bottomNavigation.filter((path) => path === '/users'),
});

const NoCompanyData = ({ company, users }) => (
    <div className="cms-panel mx-auto mt-6 max-w-md p-6 text-center">
        <h1 className="text-lg font-bold text-(--cms-ink)">{company ?? 'Your company'}</h1>
        <p className="mt-2 text-[13px] text-(--cms-muted)">Business modules are not yet available to your company.</p>
        {users && <Link to={users} className="cms-button mt-4 inline-flex" data-variant="secondary">Manage users</Link>}
    </div>
);

const Workspace = ({ role }) => {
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
    const { user } = useAuth();
    return (
        <PermissionProvider userId={user.id} enabled={RESTRICTABLE.includes(user.role)}>
            <Workspace role={role} />
        </PermissionProvider>
    );
};

export default RoleLayout;
