import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiArrowRight, FiClock, FiCornerDownLeft, FiSearch, FiX } from 'react-icons/fi';
import { messageOf } from '../projects/projectHooks';
import { useDebounced } from '../leads/leadHooks';
import { useRole } from '../roleContext';
import { useDialogDismiss } from '../useDialogDismiss';
import { usePermissions } from '../permissions/permissionContext';
import { searchApi } from './searchApi';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

// Screens that are reached from a module rather than the sidebar: [label, path, permission, workspaces that have the route].
const ACTIONS = [
    ['Add lead', '/leads/add', 'leads.create', null], ['Add project', '/projects/add', 'projects.create', ['/admin', '/project-manager']],
    ['Add client', '/clients/add', 'clients.create', ['/admin', '/project-manager']], ['Add vendor', '/vendors/add', 'vendors.manage', ['/admin', '/project-manager', '/procurement-officer']],
    ['Create estimate', '/estimates/create', 'estimates.manage', ['/admin', '/project-manager']], ['Payroll', '/finance/payroll', null, ['/admin']],
    ['Add user', '/users/add', null, ['/admin']],
];

const Highlight = ({ text, term }) => {
    useLanguage();
    const at = term ? text.toLowerCase().indexOf(term.toLowerCase()) : -1;
    if (at < 0) return text;
    return <>{text.slice(0, at)}<mark className="bg-transparent font-bold text-(--cms-brand)">{text.slice(at, at + term.length)}</mark>{text.slice(at + term.length)}</>;
};

const useSearch = (term, category, page) => {
    const [state, setState] = useState({ key: '', data: null, error: '' });
    const key = `${term}|${category}|${page}`;
    useEffect(() => {
        if (term.length < 2) return undefined;
        const controller = new AbortController();
        searchApi.search({ q: term, category: category || undefined, page: category ? page : undefined }, controller.signal)
            .then((data) => setState({ key, data, error: '' }))
            .catch((error) => { if (error.name !== 'AbortError') setState({ key, data: null, error: messageOf(error) }); });
        return () => controller.abort(); // a newer query replaces this one
    }, [term, category, page, key]);
    return { ...state, loading: term.length >= 2 && state.key !== key };
};

const SearchPalette = ({ onClose }) => {
    useLanguage();
    const navigate = useNavigate();
    const { basePath, navigation, capabilities } = useRole();
    const { can } = usePermissions();
    const [text, setText] = useState('');
    const [category, setCategory] = useState('');
    const [page, setPage] = useState(1);
    const [active, setActive] = useState(0);
    const [recent, setRecent] = useState([]);
    const input = useRef(null);
    const term = useDebounced(text.trim(), 280);
    const { data, error, loading } = useSearch(term, category, page);
    useDialogDismiss(true, onClose);

    useEffect(() => {
        const frame = requestAnimationFrame(() => input.current?.focus());
        const controller = new AbortController();
        searchApi.history(controller.signal).then((d) => setRecent(d.items)).catch(() => {});
        return () => { cancelAnimationFrame(frame); controller.abort(); };
    }, []);

    const screens = useMemo(() => [
        ...navigation.map(([label, , path]) => ({ label, path: basePath + path })),
        ...ACTIONS.filter(([, , permission, only]) => (!only || only.includes(basePath)) && (!permission || can(permission)))
            .filter(([label]) => label !== 'Add client' || capabilities.addClient)
            .map(([label, path]) => ({ label, path: basePath + path })),
    ], [navigation, basePath, can, capabilities.addClient]);

    const open = (path, remembered) => {
        if (remembered) searchApi.remember(remembered).catch(() => {});
        onClose();
        navigate(path);
    };

    const typed = text.trim();
    const sections = [];
    if (!typed) {
        if (recent.length) sections.push({ title: tr('search:SearchPalette.recent'), items: recent.map((r) => (r.kind === 'query'
            ? { key: `h${r.id}`, historyId: r.id, title: r.query, icon: FiClock, run: () => { setText(r.query); input.current?.focus(); } }
            : { key: `h${r.id}`, historyId: r.id, title: r.record.title, subtitle: r.record.category, run: () => open(basePath + r.record.path, { kind: 'record', type: r.record.type, id: r.record.id }) })) });
        sections.push({ title: tr('search:SearchPalette.goTo'), items: screens.slice(0, 8).map((s) => ({ key: s.path, title: s.label, icon: FiArrowRight, run: () => open(s.path) })) });
    } else {
        const matches = category ? [] : screens.filter((s) => s.label.toLowerCase().includes(typed.toLowerCase())).slice(0, 5);
        if (matches.length) sections.push({ title: tr('search:SearchPalette.screensAndActions'), items: matches.map((s) => ({ key: s.path, title: s.label, icon: FiArrowRight, run: () => open(s.path) })) });
        // Results are shown only for the text that is in the box now, never for an earlier keystroke.
        if (typed === term && !loading) {
            for (const group of data?.groups ?? []) {
                sections.push({
                    title: group.label, type: group.type, hasMore: group.has_more,
                    items: group.results.map((r) => ({ key: `${r.type}-${r.id}`, title: r.title, subtitle: [r.subtitle, r.status?.replaceAll('_', ' ')].filter(Boolean).join(' · '), run: () => open(basePath + r.path, { kind: 'record', type: r.type, id: r.id }) })),
                });
            }
        }
    }
    const flat = sections.flatMap((s) => s.items);
    const current = Math.min(active, Math.max(flat.length - 1, 0));
    const pending = typed.length >= 2 && (typed !== term || loading);
    const nothing = typed.length >= 2 && !pending && !error && flat.length === 0;

    const change = (value) => { setText(value); setActive(0); setPage(1); };
    const pick = (value) => { setCategory(value); setActive(0); setPage(1); input.current?.focus(); };
    const onKeyDown = (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const next = flat.length ? (current + (event.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length : 0;
            setActive(next);
            document.getElementById(`search-option-${next}`)?.scrollIntoView({ block: 'nearest' });
        } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (typed.length >= 2) searchApi.remember({ kind: 'query', query: typed }).catch(() => {});
            flat[current]?.run();
        }
    };
    const removeRecent = (id) => { setRecent((list) => list.filter((r) => r.id !== id)); searchApi.forget(id).catch(() => {}); };
    const clearRecent = () => { setRecent([]); searchApi.clear().catch(() => {}); };

    let index = -1;
    return (
        <div className="cms-overlay !items-start sm:pt-[10vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <div role="dialog" aria-modal="true" aria-label={tr('common:shared.search')} className="cms-dialog flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden !p-0">
                <div className="flex items-center gap-2 border-b border-(--cms-line) px-3">
                    <FiSearch size={17} className="shrink-0 text-(--cms-muted)" aria-hidden="true" />
                    <input ref={input} className="min-h-12 min-w-0 flex-1 border-0 bg-transparent text-base text-(--cms-ink) focus-visible:outline-0! sm:text-sm" value={text} maxLength={80} onChange={(e) => change(e.target.value)} onKeyDown={onKeyDown}
                        placeholder={tr('search:SearchPalette.searchRecordsAndScreens')} aria-label={tr('search:SearchPalette.searchRecordsAndScreens2')} role="combobox" aria-expanded="true" aria-controls="search-results" aria-activedescendant={flat.length ? `search-option-${current}` : undefined} autoComplete="off" spellCheck="false" />
                    <button type="button" className="cms-icon-button shrink-0" onClick={onClose} aria-label={tr('search:SearchPalette.closeSearch')}><FiX size={17} aria-hidden="true" /></button>
                </div>
                {typed.length >= 2 && data?.categories && (
                    <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-(--cms-line) px-3 py-2" role="group" aria-label={tr('search:SearchPalette.filterByCategory')}>
                        {[{ type: '', label: tr('common:shared.all') }, ...data.categories].map((c) => (
                            <button key={c.type} type="button" aria-pressed={category === c.type} onClick={() => pick(c.type)}
                                className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold ${category === c.type ? 'border-(--cms-brand) text-(--cms-brand)' : 'border-(--cms-line) text-(--cms-muted)'}`}>{tv(c.label)}</button>
                        ))}
                    </div>
                )}
                <div id="search-results" role="listbox" aria-label={tr('search:SearchPalette.results')} className="min-h-0 flex-1 overflow-y-auto p-1.5">
                    {sections.map((section) => (
                        <div key={section.title} role="group" aria-label={section.title}>
                            <div className="flex items-center justify-between px-2 pb-1 pt-2 text-xs font-semibold text-(--cms-muted)">
                                <span>{section.title}</span>
                                {section.title === 'Recent' && <button type="button" className="underline" onClick={clearRecent}>{tr('search:SearchPalette.clearAll')}</button>}
                                {section.hasMore && !category && <button type="button" className="underline" onClick={() => pick(section.type)}>{tr('search:SearchPalette.seeMore')}</button>}
                            </div>
                            {section.items.map((item) => {
                                index += 1;
                                const own = index;
                                const Icon = item.icon;
                                return (
                                    <div key={item.key} className={`flex items-center gap-1 rounded-lg ${own === current ? 'bg-(--cms-subtle)' : ''}`}>
                                        <div id={`search-option-${own}`} role="option" aria-selected={own === current} onClick={item.run} onMouseMove={() => setActive(own)} className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 px-2 py-1.5">
                                            {Icon && <Icon size={14} className="shrink-0 text-(--cms-muted)" aria-hidden="true" />}
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-[13px] font-medium text-(--cms-ink)"><Highlight text={item.title} term={typed} /></span>
                                                {item.subtitle && <span className="block truncate text-xs text-(--cms-muted)">{item.subtitle}</span>}
                                            </span>
                                            {own === current && <FiCornerDownLeft size={13} className="hidden shrink-0 text-(--cms-muted) sm:block" aria-hidden="true" />}
                                        </div>
                                        {item.historyId && <button type="button" className="cms-icon-button shrink-0" aria-label={tr('search:SearchPalette.removeFromRecentSearches', { title: item.title })} onClick={() => removeRecent(item.historyId)}><FiX size={13} aria-hidden="true" /></button>}
                                    </div>
                                );
                            })}
                        </div>
                    ))}
                    {pending && <p role="status" className="p-3 text-[13px] text-(--cms-muted)">{tr('search:SearchPalette.searching')}</p>}
                    {typed.length === 1 && <p className="p-3 text-[13px] text-(--cms-muted)">{tr('search:SearchPalette.typeAtLeast2Characters')}</p>}
                    {error && typed === term && <p role="alert" className="p-3 text-[13px] text-(--cms-danger)">{error}</p>}
                    {nothing && <p role="status" className="p-6 text-center text-[13px] text-(--cms-muted)">{tr('search:SearchPalette.noResultsFor', { typed })}</p>}
                    {category && data && typed === term && (page > 1 || data.groups[0]?.has_more) && (
                        <div className="flex justify-between gap-2 p-2">
                            <button type="button" className="cms-button" data-variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>{tr('common:shared.previous')}</button>
                            <button type="button" className="cms-button" data-variant="secondary" disabled={!data.groups[0]?.has_more} onClick={() => setPage(page + 1)}>{tr('common:shared.next')}</button>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default SearchPalette;
