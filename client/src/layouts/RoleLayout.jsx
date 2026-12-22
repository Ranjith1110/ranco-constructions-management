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

const RESTRICTABLE = ['project_manager', 'site_engineer', 'accountant', 'procurement_officer'];

const NoAccess = ({ home }) => (
    <div className="cms-panel mx-auto mt-6 max-w-md p-6 text-center">
        <h1 className="text-lg font-bold text-(--cms-ink)">You do not have access to this page</h1>
        <p className="mt-2 text-[13px] text-(--cms-muted)">Ask an administrator if you need it.</p>
        <Link to={home} className="cms-button mt-4 inline-flex" data-variant="secondary">Go to Dashboard</Link>
    </div>
);

const Workspace = ({ role }) => {
    const { user } = useAuth();
    const { can } = usePermissions();
    const { pathname } = useLocation();
    const config = useMemo(() => restrictWorkspace(ROLES[role], can), [role, can]);
    const key = permissionForScreen(pathname.slice(config.basePath.length));

    return (
        <RoleContext.Provider value={config}>
            <WorkspaceLayout
                sidebar={<WorkspaceSidebar {...getSidebarProps(config)} />}
                navbar={<WorkspaceNavbar name={user.name} role={roleLabel(user.role)} email={user.email} />}
                blocked={key && !can(key) ? <NoAccess home={config.basePath} /> : null}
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
