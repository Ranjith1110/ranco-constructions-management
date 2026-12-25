import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { FiSearch } from 'react-icons/fi';
import Button from '../common/Button';
import { Shell } from '../admin/user/UserDialogs';
import { matrixApi } from './superAdminApi';
import { tr, useLanguage } from '../../i18n';
import { tv } from '../../i18n/values';

// Role permissions, editable. Restrict-only, like the server: a role can lose an action it has, never gain one.
const selectClasses = 'w-full appearance-none bg-transparent text-[12px] font-semibold text-(--cms-ink-2) outline-none cursor-pointer';
const toSets = (refused) => Object.fromEntries(Object.entries(refused).map(([role, keys]) => [role, new Set(keys)]));
const sameSet = (a, b) => a.size === b.size && [...a].every((k) => b.has(k));

// Mounted once per company (keyed by the parent), so no draft or late response can reach another company.
const PermissionMatrix = ({ companyId, onDirtyChange, onSaved }) => {
    useLanguage();
    const [data, setData] = useState(null);
    const [draft, setDraft] = useState({});
    const [search, setSearch] = useState('');
    const [module, setModule] = useState('');
    const [role, setRole] = useState('');
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    const apply = useCallback((next) => { setData(next); setDraft(toSets(next.refused)); }, []);
    const load = useCallback((signal) => matrixApi.get(companyId, signal)
        .then((next) => { apply(next); setError(''); })
        .catch((e) => { if (e.name !== 'AbortError') setError(e.message); }), [apply, companyId]);

    useEffect(() => {
        const controller = new AbortController();
        load(controller.signal);
        return () => controller.abort();
    }, [load]);

    const changes = useMemo(() => {
        if (!data) return [];
        return data.roles.filter((r) => r.editable).flatMap((r) => {
            const saved = new Set(data.refused[r.value]);
            const next = draft[r.value] ?? saved;
            return sameSet(saved, next) ? [] : [{ role: r, off: [...next].filter((k) => !saved.has(k)), on: [...saved].filter((k) => !next.has(k)), refused: [...next], previous: [...saved] }];
        });
    }, [data, draft]);
    const count = changes.reduce((n, c) => n + c.off.length + c.on.length, 0);
    const dirty = count > 0;

    useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
    useEffect(() => {
        if (!dirty) return undefined;
        const warn = (event) => event.preventDefault();
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dirty]);

    if (!data) {
        return error
            ? <div role="alert" className="flex items-center justify-between gap-3 text-[13px] text-(--cms-danger)"><span>{error}</span><Button text={tr('common:shared.retry')} variant="secondary" onClick={() => load()} /></div>
            : <p className="text-sm text-(--cms-muted)">{tr('superAdmin:PermissionMatrix.loadingPermissions')}</p>;
    }

    const labelOf = (key) => {
        const p = data.permissions.find((x) => x.key === key);
        return p ? `${data.modules[p.module]}: ${p.label}` : key;
    };
    const roles = data.roles.filter((r) => !role || r.value === role);
    const term = search.trim().toLowerCase();
    const groups = Object.entries(data.modules)
        .filter(([key]) => !module || key === module)
        .map(([key, label]) => ({ key, label, rows: data.permissions.filter((p) => p.module === key && (!term || `${label} ${p.label} ${p.key}`.toLowerCase().includes(term))) }))
        .filter((g) => g.rows.length);

    const toggle = (roleKey, key) => {
        setNotice('');
        setDraft((current) => {
            const next = new Set(current[roleKey]);
            if (next.has(key)) next.delete(key); else next.add(key);
            return { ...current, [roleKey]: next };
        });
    };

    const save = async () => {
        setBusy(true);
        setError('');
        try {
            apply(await matrixApi.save(companyId, Object.fromEntries(changes.map((c) => [c.role.value, { refused: c.refused, previous: c.previous }]))));
            onSaved?.();
            setNotice(tr('superAdmin:PermissionMatrix.savedForItAppliesTo', { name: data.company.name }));
            setConfirming(false);
        } catch (e) {
            setError(e.message);
            setConfirming(false);
        }
        setBusy(false);
    };

    const cell = (r, permission) => {
        const name = `${r.label}: ${data.modules[permission.module]}, ${permission.label}`;
        if (!permission.roles.includes(r.value)) return <span className="text-(--cms-faint)" title={tr('superAdmin:PermissionMatrix.notPartOfThisRole')} aria-label={tr('superAdmin:PermissionMatrix.notPartOfThisRole2', { name })}>—</span>;
        const refused = draft[r.value] ?? new Set();
        const viewKey = `${permission.module}.view`;
        const blockedByView = permission.key !== viewKey && refused.has(viewKey);
        const changed = refused.has(permission.key) !== data.refused[r.value].includes(permission.key);
        return (
            <label className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md ${changed ? 'bg-(--cms-warning-bg) outline outline-1 outline-(--cms-warning-line)' : ''}`} title={blockedByView ? tr('superAdmin:PermissionMatrix.offBecauseViewIsOff') : changed ? tr('superAdmin:PermissionMatrix.notSavedYet') : undefined}>
                <input type="checkbox" className="h-4 w-4" aria-label={name} checked={!blockedByView && !refused.has(permission.key)} disabled={blockedByView || busy} onChange={() => toggle(r.value, permission.key)} />
            </label>
        );
    };

    return (
        <div className="flex w-full min-w-0 flex-col gap-4">
            <p className="text-[13px] text-(--cms-muted)">{data.customized ? tr('common:more.t80d626f1', { name: data.company.name }) : tr('common:more.te851ffa0', { name: data.company.name })}</p>
            <p className="max-w-3xl text-[13px] text-(--cms-muted)">
                {tr('superAdmin:PermissionMatrix.aTickedBoxMeansThe')}
            </p>

            <div className="flex flex-wrap items-center gap-3">
                <label className="cms-field-control min-w-52 flex-1 sm:max-w-xs">
                    <FiSearch size={15} className="shrink-0 cms-muted" aria-hidden="true" />
                    <span className="sr-only">{tr('superAdmin:PermissionMatrix.searchPermissions')}</span>
                    <input type="search" placeholder={tr('superAdmin:PermissionMatrix.searchPermissions2')} value={search} onChange={(e) => setSearch(e.target.value)} />
                </label>
                <label className="cms-field-control w-48">
                    <span className="sr-only">{tr('superAdmin:PermissionMatrix.filterByModule')}</span>
                    <select className={selectClasses} value={module} onChange={(e) => setModule(e.target.value)}>
                        <option value="">{tr('common:shared.allModules')}</option>
                        {Object.entries(data.modules).map(([key, label]) => <option key={key} value={key}>{tv(label)}</option>)}
                    </select>
                </label>
                <label className="cms-field-control w-48">
                    <span className="sr-only">{tr('superAdmin:PermissionMatrix.filterByRole')}</span>
                    <select className={selectClasses} value={role} onChange={(e) => setRole(e.target.value)}>
                        <option value="">{tr('common:shared.allRoles')}</option>
                        {data.roles.map((r) => <option key={r.value} value={r.value}>{tv(r.label)}</option>)}
                    </select>
                </label>
            </div>

            {error && <div role="alert" className="flex items-center justify-between gap-3 text-[13px] font-medium text-(--cms-danger)"><span>{error}</span><Button text={tr('superAdmin:PermissionMatrix.reload')} variant="secondary" onClick={() => load()} /></div>}
            {notice && <p role="status" className="text-sm font-semibold text-(--cms-ink)">{notice}</p>}

            <div className="cms-panel overflow-hidden">
                <div className="max-h-[65vh] overflow-auto">
                    <table className="w-full min-w-max border-collapse text-start text-[13px]">
                        <thead>
                            <tr>
                                <th scope="col" className="sticky top-0 start-0 z-20 min-w-48 border-b border-(--cms-line) bg-(--cms-subtle) px-3 py-3 text-xs font-semibold text-(--cms-muted)">{tr('superAdmin:PermissionMatrix.permission')}</th>
                                {roles.map((r) => <th key={r.value} scope="col" className="sticky top-0 z-10 min-w-28 border-b border-(--cms-line) bg-(--cms-subtle) px-3 py-3 text-center text-xs font-semibold text-(--cms-muted)">{tv(r.label)}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            {groups.map((group) => (
                                <Fragment key={group.key}>
                                    <tr><th colSpan={roles.length + 1} scope="colgroup" className="border-b border-(--cms-line) px-3 pt-4 pb-1 text-start text-sm font-bold text-(--cms-ink)"><span className="sticky start-3">{tv(group.label)}</span></th></tr>
                                    {group.rows.map((p) => (
                                        <tr key={p.key} className="border-b border-(--cms-line)">
                                            <th scope="row" className="sticky start-0 z-10 bg-(--cms-surface) px-3 py-1.5 text-start font-medium text-(--cms-ink)">{tv(p.label)}</th>
                                            {roles.map((r) => <td key={r.value} className="px-3 py-1.5 text-center">{cell(r, p)}</td>)}
                                        </tr>
                                    ))}
                                </Fragment>
                            ))}
                            {!groups.length && <tr><td colSpan={roles.length + 1} className="px-4 py-10 text-center text-(--cms-muted)">{tr('superAdmin:PermissionMatrix.noPermissionsMatchTheseFilters')}</td></tr>}
                        </tbody>
                    </table>
                </div>
            </div>

            <div className="bottom-0 sm:sticky z-20 flex flex-wrap items-center justify-end gap-3 border-t border-(--cms-line) bg-(--cms-surface) p-3">
                <p className="me-auto text-[13px] text-(--cms-muted)" role="status">{dirty ? `${count} unsaved ${count === 1 ? 'change' : 'changes'}` : tr('common:shared.noUnsavedChanges')}</p>
                <Button text={tr('common:shared.discardChanges')} variant="secondary" disabled={!dirty || busy} onClick={() => setDraft(toSets(data.refused))} />
                <Button text={tr('common:shared.saveChanges')} disabled={!dirty || busy} onClick={() => setConfirming(true)} />
            </div>

            {confirming && (
                <Shell id="matrix-confirm-title" title={tr('superAdmin:PermissionMatrix.changeAccess')} confirmText={tr('common:more.t179359b3')} busy={busy} onConfirm={save} onCancel={() => setConfirming(false)}>
                    <p>{tr('superAdmin:PermissionMatrix.thisChangesWhatPeopleAt')} <strong>{data.company.name}</strong> {tr('superAdmin:PermissionMatrix.canDoFromTheirNext')}</p>
                    <div className="max-h-64 overflow-y-auto rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-2">
                        {changes.map((c) => (
                            <div key={c.role.value} className="py-1">
                                <p className="font-bold text-(--cms-ink)">{tv(c.role.label)}</p>
                                <ul className="list-disc ps-5">
                                    {c.off.map((k) => <li key={k}>{tr('superAdmin:PermissionMatrix.turnOff', { k: labelOf(k) })}</li>)}
                                    {c.on.map((k) => <li key={k}>{tr('superAdmin:PermissionMatrix.turnBackOn', { k: labelOf(k) })}</li>)}
                                </ul>
                            </div>
                        ))}
                    </div>
                </Shell>
            )}
        </div>
    );
};

export default PermissionMatrix;
