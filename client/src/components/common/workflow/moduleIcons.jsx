import { FiActivity, FiBox, FiBriefcase, FiClock, FiDollarSign, FiEdit3, FiFileText, FiFlag, FiGitBranch, FiGlobe, FiGrid, FiHardDrive, FiLogIn, FiLogOut, FiPlay, FiSettings, FiShield, FiTarget, FiTool, FiTruck, FiUser, FiUserCheck, FiUsers } from 'react-icons/fi';

// Presentation only: which icon a module's step shows. Permissions never come from here.
const ICONS = {
    start: FiPlay, end: FiFlag, login: FiLogIn, logout: FiLogOut, dashboard: FiGrid, leads: FiTarget, clients: FiUsers, projects: FiBriefcase, change_orders: FiEdit3,
    labour: FiUserCheck, subcontractors: FiTool, assets: FiHardDrive, finance: FiDollarSign, vendors: FiTruck, users: FiUser, company: FiSettings, audit: FiShield,
    workflow: FiGitBranch, estimates: FiFileText, inventory: FiBox, field_operations: FiActivity, payroll: FiClock, portals: FiGlobe,
};
export const ModuleIcon = ({ name, ...props }) => {
    const Icon = ICONS[name] ?? FiGrid;
    return <Icon {...props} />;
};
