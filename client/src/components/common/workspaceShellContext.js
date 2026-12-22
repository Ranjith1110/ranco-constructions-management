import { createContext, useContext } from 'react';

// UI-only state shared by the workspace sidebar and top bar (mobile drawer).
export const WorkspaceShellContext = createContext({
    drawerOpen: false,
    openDrawer: () => {},
    closeDrawer: () => {},
    toggleDrawer: () => {},
});

export const useWorkspaceShell = () => useContext(WorkspaceShellContext);
