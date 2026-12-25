import { useCallback, useMemo, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { WorkspaceShellContext } from '../components/common/workspaceShellContext';
import { tr, useLanguage } from '../i18n';

// Pages that should keep a readable measure instead of stretching with the workspace.
const FORM_PAGE = /\/(?:(?:clients|leads|projects|users)\/(?:add|[^/]+\/edit)|vendors\/(?:add|products\/add)|finance\/(?:add-(?:income|expense)|(?:income|expense)\/add))\/?$/;
const STANDARD_PAGE = /\/(?:company-settings|my-attendance)\/?$/;

const widthVariant = (pathname) => {
    if (FORM_PAGE.test(pathname)) return 'form';
    if (STANDARD_PAGE.test(pathname)) return 'standard';
    return undefined;
};

const WorkspaceLayout = ({ sidebar, navbar, blocked }) => {
    useLanguage();
    const { pathname } = useLocation();
    const [drawerOpen, setDrawerOpen] = useState(false);
    const openDrawer = useCallback(() => setDrawerOpen(true), []);
    const closeDrawer = useCallback(() => setDrawerOpen(false), []);
    const toggleDrawer = useCallback(() => setDrawerOpen((open) => !open), []);
    const shell = useMemo(
        () => ({ drawerOpen, openDrawer, closeDrawer, toggleDrawer }),
        [drawerOpen, openDrawer, closeDrawer, toggleDrawer],
    );

    return (
        <WorkspaceShellContext.Provider value={shell}>
            <div className="cms-shell" data-sheet-open={drawerOpen || undefined}>
                <a href="#workspace-main" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[100] focus:rounded-md focus:bg-(--cms-surface) focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:shadow-lg">
                    {tr('common:WorkspaceLayout.skipToContent')}
                </a>
                {sidebar}
                <div className="cms-workspace">
                    {navbar}
                    <main id="workspace-main" className="cms-content" tabIndex={-1}>
                        <div className="cms-content-inner" data-width={widthVariant(pathname)}>
                            {blocked ?? <Outlet />}
                        </div>
                    </main>
                </div>
            </div>
        </WorkspaceShellContext.Provider>
    );
};

export default WorkspaceLayout;
