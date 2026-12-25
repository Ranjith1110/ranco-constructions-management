import { useTheme } from './themeContext';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FiChevronsLeft, FiChevronsRight, FiLogOut, FiMoreHorizontal, FiX } from 'react-icons/fi';
import { useSignOut } from './auth/useAuth';
import { useWorkspaceShell } from './workspaceShellContext';
import { tr, useLanguage } from '../../i18n';
import { navLabel } from './roleConfig';

const COLLAPSE_KEY = 'cms-sidebar-collapsed';
const PERSONAL_PATH = /\/my-attendance$/;

// Shorter labels for the mobile bottom navigation only.
const SHORT_LABELS = {
    get 'Field Operations'() { return tr('common:WorkspaceSidebar.fieldOps'); },
    get 'My Attendance'() { return tr('common:shared.attendance'); },
    get 'Bid Invitations'() { return tr('common:WorkspaceSidebar.bids'); },
    get 'Company Settings'() { return tr('common:WorkspaceSidebar.settings'); },
};

// Sidebar groups (presentation only): each module's last URL segment decides its heading. Order, destinations and
// role filtering still come from roleConfig; a role only ever sees the groups that hold one of its own items.
const GROUPS = [
    ['Overview', ['']],
    ['Commercial', ['leads', 'clients', 'estimates']],
    ['Operations', ['projects', 'field-operations', 'vendors', 'bid-invitations', 'inventory', 'assets']],
    ['Finance', ['finance']],
    ['Administration', ['users', 'staff-attendance', 'audit-trail', 'workflow', 'company-settings']],
    ['Personal', ['my-attendance']],
];
// Small workspaces (client, vendor) read better as one plain list.
const MIN_ITEMS_FOR_GROUPS = 5;

const groupOf = (path) => {
    const segment = path.split('/').slice(2).join('/');
    const found = GROUPS.find(([, segments]) => segments.includes(segment));
    return found ? found[0] : 'Operations';
};

const groupItems = (items) => GROUPS
    .map(([title]) => ({ title, items: items.filter((item) => groupOf(item.path) === title) }))
    .filter((group) => group.items.length > 0);

const readCollapsed = () => {
    try {
        return localStorage.getItem(COLLAPSE_KEY) === 'true';
    } catch {
        return false;
    }
};

const Brand = ({ compact = false }) => {
    useLanguage();
    const { brandLogo } = useTheme();
    return (
        <>
            <img src={brandLogo ?? '/logo.png'} alt="" className="cms-sidebar-logo" data-custom={brandLogo ? 'true' : undefined} />
            {!compact && (
                <div className="min-w-0">
                    <p className="cms-sidebar-title">{tr('common:shared.ranco')}</p>
                    <p className="cms-sidebar-subtitle">{tr('common:WorkspaceSidebar.constructionManagement')}</p>
                </div>
            )}
        </>
    );
};

// Collapsed-rail tooltips are fixed-position so the nav can scroll without clipping them.
const placeTip = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty('--cms-tip-y', `${rect.top + rect.height / 2}px`);
};

const WorkspaceSidebar = ({ items, primary = [] }) => {
    useLanguage();
    const [collapsed, setCollapsed] = useState(readCollapsed);
    const { pathname } = useLocation();
    const navigate = useNavigate();
    const signOut = useSignOut();
    const { drawerOpen, closeDrawer, toggleDrawer } = useWorkspaceShell();
    const drawerRef = useRef(null);
    const currentPath = pathname.replace(/\/+$/, '');

    const workItems = items.filter((item) => !PERSONAL_PATH.test(item.path));
    const personalItems = items.filter((item) => PERSONAL_PATH.test(item.path));

    useEffect(() => {
        try {
            localStorage.setItem(COLLAPSE_KEY, String(collapsed));
        } catch {
            // Collapsing still works without storage.
        }
    }, [collapsed]);

    // Close the drawer whenever the route changes.
    useEffect(() => {
        closeDrawer();
    }, [pathname, closeDrawer]);

    // Drawer: Escape to close, focus moves in on open and back to the menu button on close.
    useEffect(() => {
        if (!drawerOpen) return undefined;
        const trigger = document.activeElement;
        const panel = drawerRef.current;
        panel?.querySelector('[data-autofocus]')?.focus();
        const onKey = (event) => {
            if (event.key === 'Escape') {
                closeDrawer();
                return;
            }
            if (event.key !== 'Tab' || !panel) return;
            const focusable = panel.querySelectorAll('button, a[href]');
            if (!focusable.length) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('keydown', onKey);
            if (trigger instanceof HTMLElement) trigger.focus();
        };
    }, [drawerOpen, closeDrawer]);

    // The single best match for the current URL (longest matching path).
    const activePath = items.reduce((best, { path }) => {
        const matches = currentPath === path || currentPath.startsWith(path + '/');
        return matches && path.length > (best?.length ?? -1) ? path : best;
    }, null);
    const tabItems = primary.map((path) => items.find((item) => item.path === path)).filter(Boolean);
    const moreItems = items.filter((item) => !tabItems.includes(item));
    const moreWork = moreItems.filter((item) => !PERSONAL_PATH.test(item.path));
    const morePersonal = moreItems.filter((item) => PERSONAL_PATH.test(item.path));
    const hasMore = moreItems.length > 0;
    const moreActive = hasMore && !tabItems.some((item) => item.path === activePath);

    const isActive = (path, index) => currentPath === path || (index > 0 && currentPath.startsWith(path + '/'));

    const renderItems = (list, iconOnly, offset = 0) => list.map(({ name, icon: Icon, path }, i) => {
        const index = items.indexOf(list[i]);
        const active = isActive(path, index === -1 ? i + offset : index);
        return (
            <button
                key={path}
                type="button"
                className="cms-nav-item"
                aria-current={active ? 'page' : undefined}
                aria-label={iconOnly ? navLabel(name) : undefined}
                onClick={() => navigate(path)}
                onPointerEnter={iconOnly ? placeTip : undefined}
                onFocus={iconOnly ? placeTip : undefined}
            >
                <Icon size={17} aria-hidden="true" />
                <span className={iconOnly ? 'sr-only' : 'cms-nav-label'}>{navLabel(name)}</span>
                {iconOnly && <span className="cms-nav-tooltip" aria-hidden="true">{navLabel(name)}</span>}
            </button>
        );
    });

    const renderNav = (iconOnly) => {
        if (items.length < MIN_ITEMS_FOR_GROUPS) {
            return (
                <>
                    {renderItems(workItems, iconOnly)}
                    {personalItems.length > 0 && (
                        <>
                            <p className="cms-sidebar-section" aria-hidden={iconOnly || undefined}>{tr('common:WorkspaceSidebar.personal')}</p>
                            {renderItems(personalItems, iconOnly, workItems.length)}
                        </>
                    )}
                </>
            );
        }
        return groupItems(items).map((group, i) => (
            <div key={group.title} className="cms-sidebar-group" role="group" aria-labelledby={`nav-group-${i}`}>
                <p id={`nav-group-${i}`} className="cms-sidebar-section" aria-hidden={iconOnly || undefined}>{navLabel(group.title)}</p>
                {renderItems(group.items, iconOnly)}
            </div>
        ));
    };

    const renderSignOut = (iconOnly) => (
        <button className="cms-nav-item" type="button" onClick={signOut} aria-label={iconOnly ? tr('common:shared.signOut') : undefined} onPointerEnter={iconOnly ? placeTip : undefined} onFocus={iconOnly ? placeTip : undefined}>
            <FiLogOut size={17} aria-hidden="true" />
            <span className={iconOnly ? 'sr-only' : 'cms-nav-label'}>{tr('common:shared.signOut')}</span>
            {iconOnly && <span className="cms-nav-tooltip" aria-hidden="true">{tr('common:shared.signOut')}</span>}
        </button>
    );

    return (
        <>
            <aside className="cms-sidebar" data-collapsed={collapsed} aria-label={tr('common:WorkspaceSidebar.primary')}>
                <div className="cms-sidebar-brand">
                    <Brand compact={collapsed} />
                </div>
                <nav id="workspace-navigation" className="cms-sidebar-scroll" aria-label={tr('common:WorkspaceSidebar.workspace')}>
                    {renderNav(collapsed)}
                </nav>
                <div className="cms-sidebar-footer">
                    {renderSignOut(collapsed)}
                    <button
                        className="cms-nav-item"
                        type="button"
                        onClick={() => setCollapsed((value) => !value)}
                        onPointerEnter={collapsed ? placeTip : undefined}
                        onFocus={collapsed ? placeTip : undefined}
                        aria-controls="workspace-navigation"
                        aria-expanded={!collapsed}
                        aria-label={collapsed ? tr('common:WorkspaceSidebar.expandSidebar') : tr('common:WorkspaceSidebar.collapseSidebar')}
                    >
                        {collapsed ? <FiChevronsRight size={17} aria-hidden="true" className="rtl:-scale-x-100" /> : <FiChevronsLeft size={17} aria-hidden="true" className="rtl:-scale-x-100" />}
                        {!collapsed && <span className="cms-nav-label">{tr('common:WorkspaceSidebar.collapse')}</span>}
                        {collapsed && <span className="cms-nav-tooltip" aria-hidden="true">{tr('common:WorkspaceSidebar.expandSidebar')}</span>}
                    </button>
                </div>
            </aside>

            {hasMore && (
                <>
                    <div className="cms-drawer-backdrop" data-open={drawerOpen} onClick={closeDrawer} aria-hidden="true" />
                    <aside
                        ref={drawerRef}
                        id="workspace-drawer"
                        className="cms-drawer"
                        data-open={drawerOpen}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="workspace-drawer-title"
                        aria-hidden={!drawerOpen}
                        inert={!drawerOpen ? true : undefined}
                    >
                        <div className="cms-sheet-handle" aria-hidden="true" />
                        <div className="cms-sheet-header">
                            <h2 id="workspace-drawer-title" className="cms-sheet-title">{tr('common:WorkspaceSidebar.more')}</h2>
                            <button type="button" className="cms-icon-button" onClick={closeDrawer} aria-label={tr('common:WorkspaceSidebar.closeMenu')} data-autofocus>
                                <FiX size={18} aria-hidden="true" />
                            </button>
                        </div>
                        <nav className="cms-sheet-scroll" aria-label={tr('common:WorkspaceSidebar.moreModules')}>
                            <div className="cms-sheet-grid">
                                {moreWork.map(({ name, icon: Icon, path }) => (
                                    <button
                                        key={path}
                                        type="button"
                                        className="cms-sheet-item"
                                        aria-current={path === activePath ? 'page' : undefined}
                                        onClick={() => navigate(path)}
                                    >
                                        <span className="cms-sheet-icon" aria-hidden="true"><Icon size={18} /></span>
                                        <span className="cms-nav-label">{navLabel(name)}</span>
                                    </button>
                                ))}
                            </div>
                            {morePersonal.length > 0 && (
                                <>
                                    <p className="cms-sheet-section">{tr('common:WorkspaceSidebar.personal')}</p>
                                    <div className="cms-sheet-grid">
                                        {morePersonal.map(({ name, icon: Icon, path }) => (
                                            <button
                                                key={path}
                                                type="button"
                                                className="cms-sheet-item"
                                                aria-current={path === activePath ? 'page' : undefined}
                                                onClick={() => navigate(path)}
                                            >
                                                <span className="cms-sheet-icon" aria-hidden="true"><Icon size={18} /></span>
                                                <span className="cms-nav-label">{navLabel(name)}</span>
                                            </button>
                                        ))}
                                    </div>
                                </>
                            )}
                        </nav>
                        <div className="cms-sheet-footer">
                            <button className="cms-sheet-item" type="button" onClick={signOut}>
                                <span className="cms-sheet-icon" aria-hidden="true"><FiLogOut size={18} /></span>
                                <span className="cms-nav-label">{tr('common:shared.signOut')}</span>
                            </button>
                        </div>
                    </aside>
                </>
            )}

            <nav className="cms-bottom-nav" aria-label={tr('common:WorkspaceSidebar.primary')} data-count={tabItems.length + (hasMore ? 1 : 0)}>
                {tabItems.map(({ name, icon: Icon, path }) => (
                    <button
                        key={path}
                        type="button"
                        className="cms-bottom-item"
                        aria-current={path === activePath ? 'page' : undefined}
                        onClick={() => navigate(path)}
                    >
                        <span className="cms-bottom-icon" aria-hidden="true"><Icon size={20} /></span>
                        <span className="cms-bottom-label">{SHORT_LABELS[name] ?? navLabel(name)}</span>
                    </button>
                ))}
                {hasMore && (
                    <button
                        type="button"
                        className="cms-bottom-item"
                        data-active={moreActive || undefined}
                        onClick={toggleDrawer}
                        aria-haspopup="dialog"
                        aria-controls="workspace-drawer"
                        aria-expanded={drawerOpen}
                    >
                        <span className="cms-bottom-icon" aria-hidden="true"><FiMoreHorizontal size={20} /></span>
                        <span className="cms-bottom-label">{tr('common:WorkspaceSidebar.more')}</span>
                    </button>
                )}
            </nav>
        </>
    );
};

export default WorkspaceSidebar;
