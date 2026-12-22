import { createContext, useContext } from 'react';

// Without a provider (public pages, client and vendor workspaces) nothing is hidden; the server enforces access regardless.
export const PermissionContext = createContext({ ready: false, can: () => true });
export const usePermissions = () => useContext(PermissionContext);
