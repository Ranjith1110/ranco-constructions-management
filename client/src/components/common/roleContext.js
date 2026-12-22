import { createContext, useContext } from 'react';
import { useNavigate } from 'react-router-dom';

// Provided by RoleLayout. Holds the active role's entry from roleConfig.js.
export const RoleContext = createContext(null);

export const useRole = () => useContext(RoleContext);

// Builds role-prefixed URLs: rolePath('/leads/add') -> '/admin/leads/add'.
export const useRolePath = () => {
    const { basePath } = useRole();
    return (path = '') => basePath + path;
};

// Back / cancel behaviour of a form or detail screen.
// 'back' roles return to the previous screen; 'replace' roles go to the given parent page.
export const useExit = () => {
    const navigate = useNavigate();
    const { basePath, exitBehavior } = useRole();
    return (parentPath) => (
        exitBehavior === 'back' ? navigate(-1) : navigate(basePath + parentPath, { replace: true })
    );
};
