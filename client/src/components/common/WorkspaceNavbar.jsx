import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FiArrowLeft, FiChevronRight, FiKey, FiLogOut, FiMoon, FiSearch, FiSun } from 'react-icons/fi';
import { useAuth, useSignOut } from './auth/useAuth';
import { useTheme } from './themeContext';
import { toLabel } from './formatLabel';
import NotificationBell from './NotificationBell';
import SearchPalette from './search/SearchPalette';

const dateFormat = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const timeFormat = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit' });

const SEGMENT_LABELS = {
    'field-operations': 'Field Operations',
    'company-settings': 'Company Settings',
    'roles-matrix': 'All Roles Matrix',
    palette: 'Company Branding',
    admins: 'Admins',
    'my-attendance': 'My Attendance',
    'bid-invitations': 'Bid Invitations',
    '3d-viewer': '3D drawings',
    'add-income': 'Add income',
    'add-expense': 'Add expense',
};

const SEARCH_ROLES = ['admin', 'project_manager', 'site_engineer', 'accountant', 'procurement_officer'];
const SHORTCUT = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';

const labelFor = (segment) => {
    if (SEGMENT_LABELS[segment]) return SEGMENT_LABELS[segment];
    if (/^\d+$/.test(segment)) return `#${segment}`;
    return segment.replaceAll('-', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
};

const SINGULAR = {
    projects: 'Project',
    leads: 'Lead',
    clients: 'Client',
    vendors: 'Vendor',
    users: 'User',
    admins: 'Admin',
    estimates: 'Estimate',
    products: 'Products',
    income: 'Income',
    expense: 'Expense',
};

const NESTED_TITLES = {
    edit: (s) => `Edit ${(SINGULAR[s[0]] ?? labelFor(s[0])).toLowerCase()}`,
    finance: () => 'Project finance',
    procurement: () => 'Procurement',
    '3d-viewer': () => '3D drawings',
    payroll: () => 'Payroll',
    'add-income': () => 'Add income',
    'add-expense': () => 'Add expense',
};

// Title for a nested (detail, add or edit) screen, taken from the URL.
const nestedTitle = (s) => {
    const last = s[s.length - 1];
    if (last === 'add' || last === 'create') {
        const subject = s[s.length - 2];
        const verb = last === 'add' ? 'Add' : 'Create';
        return `${verb} ${(SINGULAR[subject] ?? labelFor(subject)).toLowerCase()}`;
    }
    if (/^\d+$/.test(last)) return `${SINGULAR[s[s.length - 2]] ?? labelFor(s[s.length - 2])} details`;
    return NESTED_TITLES[last]?.(s) ?? labelFor(last);
};

// Safe parent for the back button when there is no in-app history.
const parentPath = (rolePath, s) => {
    const last = s[s.length - 1];
    const drop = (last === 'add' || last === 'create') && ['income', 'expense', 'products'].includes(s[s.length - 2]) ? 2 : 1;
    return [rolePath, ...s.slice(0, -drop)].join('/');
};

// Profile button with a small menu: who is signed in, change password, sign out.
const ProfileMenu = ({ name, role, email, initials, showDetails }) => {
    const [open, setOpen] = useState(false);
    const ref = useRef(null);
    const navigate = useNavigate();
    const signOut = useSignOut();

    useEffect(() => {
        if (!open) return undefined;
        const outside = (event) => { if (!ref.current?.contains(event.target)) setOpen(false); };
        const escape = (event) => { if (event.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', outside);
        document.addEventListener('keydown', escape);
        return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape); };
    }, [open]);

    return (
        <div className="relative" ref={ref}>
            <button className="cms-profile-button" type="button" aria-label={`Profile: ${name}, ${role}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                <span className="cms-topbar-avatar" aria-hidden="true">{initials}</span>
                {showDetails && (
                    <span className="hidden min-w-0 leading-tight lg:block" aria-hidden="true">
                        <span className="block max-w-36 truncate text-[13px] font-semibold text-(--cms-nav-text)">{name}</span>
                        <span className="block max-w-36 truncate text-xs text-(--cms-nav-muted)">{role}</span>
                    </span>
                )}
            </button>
            {open && (
                <div className="cms-popover !w-64" role="menu">
                    <div className="border-b border-(--cms-line) px-3 py-2.5">
                        <p className="truncate text-[13px] font-semibold text-(--cms-ink)">{name}</p>
                        <p className="truncate text-xs text-(--cms-muted)">{email}</p>
                        <p className="mt-0.5 text-xs text-(--cms-muted)">{role}</p>
                    </div>
                    <button type="button" role="menuitem" className="cms-menu-item" onClick={() => { setOpen(false); navigate('/change-password'); }}>
                        <FiKey size={15} aria-hidden="true" />Change password
                    </button>
                    <button type="button" role="menuitem" className="cms-menu-item" onClick={signOut}>
                        <FiLogOut size={15} aria-hidden="true" />Sign out
                    </button>
                </div>
            )}
        </div>
    );
};

const WorkspaceNavbar = ({ name, role, email }) => {
    const { pathname } = useLocation();
    const { isDarkMode, toggleTheme, brandLogo } = useTheme();
    const navigate = useNavigate();
    const [date, setDate] = useState(() => new Date());
    const [searchOpen, setSearchOpen] = useState(false);
    const { user } = useAuth();
    const businessAccess = user?.business_access !== false;
    const searchable = businessAccess && SEARCH_ROLES.includes(user?.role);

    const segments = pathname.split('/').filter(Boolean).slice(1);
    // The platform administrator has no dashboard: its home screen is Admin Management.
    const crumbs = segments.length ? segments.map(labelFor) : [pathname.startsWith('/super-admin') ? 'Admin Management' : 'Dashboard'];
    const section = crumbs[0];
    const trail = crumbs.slice(1);
    const rolePath = '/' + pathname.split('/').filter(Boolean)[0];
    const isNested = segments.length > 1;
    const [pageTitle, setPageTitle] = useState(null);
    const headingTitle = pageTitle?.path === pathname ? pageTitle.text : null;
    const screenTitle = isNested ? headingTitle ?? nestedTitle(segments) : section;
    const screenContext = (pageTitle?.path === pathname && pageTitle.context) || section;
    const initials = name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase();

    useEffect(() => {
        const interval = setInterval(() => setDate(new Date()), 30000);
        return () => clearInterval(interval);
    }, []);

    // Ctrl+K / Cmd+K, except while typing in a field.
    useEffect(() => {
        if (!searchable) return undefined;
        const shortcut = (event) => {
            if (event.key?.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
            if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]') || document.querySelector('.cms-overlay')) return;
            event.preventDefault();
            setSearchOpen(true);
        };
        document.addEventListener('keydown', shortcut);
        return () => document.removeEventListener('keydown', shortcut);
    }, [searchable]);

    // On nested screens the app header carries the page's own <h1> text, and
    // the in-page heading is visually hidden below 1024px to avoid repeating it.
    useEffect(() => {
        if (!isNested) return undefined;
        let heading = null;
        let backLink = null;
        const frame = requestAnimationFrame(() => {
            heading = document.querySelector('#workspace-main h1');
            const text = heading?.textContent?.trim();
            if (!heading || !text) return;
            heading.setAttribute('data-appbar-title', '');
            // The page's own "Back to …" link duplicates the header back button.
            const scope = heading.parentElement?.parentElement ?? heading.parentElement;
            backLink = [...(scope?.querySelectorAll('button, a') ?? [])]
                .filter((el) => el.querySelector('svg') && (el.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING))
                .pop() ?? null;
            const backText = backLink?.textContent?.trim().replace(/^back( to)?\s*/i, '');
            if (backLink && backText && backText.length <= 40) backLink.setAttribute('data-appbar-back', '');
            else backLink = null;
            setPageTitle({ path: pathname, text, context: backLink ? toLabel(backText) : null });
        });
        return () => {
            cancelAnimationFrame(frame);
            heading?.removeAttribute('data-appbar-title');
            backLink?.removeAttribute('data-appbar-back');
        };
    }, [pathname, isNested]);

    const goBack = () => {
        if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
        else navigate(parentPath(rolePath, segments));
    };

    const handleTheme = () => {
        const root = document.documentElement;
        root.classList.add('cms-theme-transition');
        toggleTheme();
        window.setTimeout(() => root.classList.remove('cms-theme-transition'), 260);
    };

    const themeButton = (
        <button
            className="cms-icon-button"
            type="button"
            onClick={handleTheme}
            aria-label={isDarkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDarkMode ? 'Light theme' : 'Dark theme'}
        >
            {isDarkMode ? <FiSun size={18} aria-hidden="true" /> : <FiMoon size={18} aria-hidden="true" />}
        </button>
    );

    // Notifications are business events; the platform administrator has none (the server refuses the request).
    const notificationsButton = user?.role === 'super_admin' || !businessAccess ? null : <NotificationBell />;

    return (
        <header className="cms-topbar">
            {/* Mobile and tablet app header (below 1024px) */}
            <div className="cms-appbar lg:hidden">
                <>
                        {isNested ? (
                            <button type="button" className="cms-icon-button cms-appbar-back" onClick={goBack} aria-label="Go back">
                                <FiArrowLeft size={20} aria-hidden="true" />
                            </button>
                        ) : (
                            <img src={brandLogo ?? '/logo.png'} alt="" className="cms-appbar-logo" data-custom={brandLogo ? 'true' : undefined} />
                        )}
                        <div className="cms-appbar-heading">
                            {isNested ? (
                                <>
                                    <p className="cms-appbar-title">{screenTitle}</p>
                                    <p className="cms-appbar-subtitle">{screenContext}</p>
                                </>
                            ) : (
                                <>
                                    <p className="cms-appbar-title">Ranco</p>
                                    <p className="cms-appbar-subtitle">{role}</p>
                                </>
                            )}
                        </div>
                        <div className="cms-appbar-actions">
                            {searchable && (
                                <button type="button" className="cms-icon-button" onClick={() => setSearchOpen(true)} aria-label="Search">
                                    <FiSearch size={18} aria-hidden="true" />
                                </button>
                            )}
                            {themeButton}
                            {notificationsButton}
                            <ProfileMenu name={name} role={role} email={email} initials={initials} />
                        </div>
                </>
            </div>

            {/* Desktop header (1024px and above) */}
            <div className="flex min-w-0 items-center gap-1.5 max-lg:hidden lg:gap-3">
                <nav aria-label="Breadcrumb" className="min-w-0">
                    <ol className="cms-topbar-context">
                        <li className="hidden shrink-0 sm:block">{role}</li>
                        <li className="hidden shrink-0 sm:block" aria-hidden="true"><FiChevronRight size={13} /></li>
                        <li className="min-w-0"><strong aria-current={trail.length ? undefined : 'page'}>{section}</strong></li>
                        {trail.map((crumb, i) => (
                            <li key={`${crumb}-${i}`} className="hidden min-w-0 items-center gap-1.5 md:flex">
                                <FiChevronRight size={13} className="shrink-0" aria-hidden="true" />
                                <span className={`truncate ${i === trail.length - 1 ? 'text-(--cms-nav-text)' : ''}`} aria-current={i === trail.length - 1 ? 'page' : undefined}>{crumb}</span>
                            </li>
                        ))}
                    </ol>
                </nav>
            </div>

            <div className="flex shrink-0 items-center gap-1 max-lg:hidden sm:gap-1.5">
                {searchable && (
                    <button type="button" className="cms-topbar-search hidden w-56 cursor-pointer text-left md:flex xl:w-72" onClick={() => setSearchOpen(true)} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K">
                        <FiSearch size={15} className="shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">Search…</span>
                        <kbd className="shrink-0 rounded border border-(--cms-nav-line) px-1.5 text-[11px]">{SHORTCUT}</kbd>
                    </button>
                )}
                {searchable && <button type="button" className="cms-icon-button md:hidden" onClick={() => setSearchOpen(true)} aria-label="Search"><FiSearch size={18} aria-hidden="true" /></button>}
                <time dateTime={date.toISOString()} className="hidden whitespace-nowrap px-2 text-[13px] tabular-nums text-(--cms-nav-muted) xl:block">
                    {dateFormat.format(date)} · {timeFormat.format(date)}
                </time>
                <span className="cms-topbar-divider mx-1 hidden xl:block" aria-hidden="true" />
                {themeButton}
                {notificationsButton}
                <ProfileMenu name={name} role={role} email={email} initials={initials} showDetails />
            </div>
            {searchOpen && <SearchPalette onClose={() => setSearchOpen(false)} />}
        </header>
    );
};

export default WorkspaceNavbar;
