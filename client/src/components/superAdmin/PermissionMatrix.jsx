import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { FiSearch } from 'react-icons/fi';
import Button from '../common/Button';
import { Shell } from '../admin/user/UserDialogs';
import { matrixApi } from './superAdminApi';

// Role permissions, editable. Restrict-only, like the server: a role can lose an action it has, never gain one.
const selectClasses = 'w-full appearance-none bg-transparent text-[12px] font-semibold text-(--cms-ink-2) outline-none cursor-pointer';
const toSets = (refused) => Object.fromEntries(Object.entries(refused).map(([role, keys]) => [role, new Set(keys)]));
const sameSet = (a, b) => a.size === b.size && [...a].every((k) => b.has(k));

// Mounted once per company (keyed by the parent), so no draft or late response can reach another company.
const PermissionMatrix = ({ companyId, onDirtyChange, onSaved }) => {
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
            ? <div role="alert" className="flex items-center justify-between gap-3 text-[13px] text-(--cms-danger)"><span>{error}</span><Button text="Retry" variant="secondary" onClick={() => load()} /></div>
            : <p className="text-sm text-(--cms-muted)">Loading permissions…</p>;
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
            setNotice(`Saved for ${data.company.name}. It applies to the next request each affected person makes.`);
            setConfirming(false);
        } catch (e) {
            setError(e.message);
            setConfirming(false);
        }
        setBusy(false);
    };

    const cell = (r, permission) => {
        const name = `${r.label}: ${data.modules[permission.module]}, ${permission.label}`;
        if (!permission.roles.includes(r.value)) return <span className="text-(--cms-faint)" title="Not part of this role" aria-label={`${name}: not part of this role`}>—</span>;
        const refused = draft[r.value] ?? new Set();
        const viewKey = `${permission.module}.view`;
        const blockedByView = permission.key !== viewKey && refused.has(viewKey);
        const changed = refused.has(permission.key) !== data.refused[r.value].includes(permission.key);
        return (
            <label className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md ${changed ? 'bg-(--cms-warning-bg) outline outline-1 outline-(--cms-warning-line)' : ''}`} title={blockedByView ? 'Off because View is off' : changed ? 'Not saved yet' : undefined}>
                <input type="checkbox" className="h-4 w-4" aria-label={name} checked={!blockedByView && !refused.has(permission.key)} disabled={blockedByView || busy} onChange={() => toggle(r.value, permission.key)} />
            </label>
        );
    };

    return (
        <div className="flex w-full min-w-0 flex-col gap-4">
            <p className="text-[13px] text-(--cms-muted)">{data.customized ? `${data.company.name} has its own permissions.` : `${data.company.name} uses the default permissions. Saving a change gives it its own.`}</p>
            <p className="max-w-3xl text-[13px] text-(--cms-muted)">
                A ticked box means the role may perform the action. A dash means the server never gives that role the action, so it cannot be granted here.
                Ticking never widens which records a person sees: project assignment and ownership limits still apply. Client and Vendor have no server permissions.
            </p>

            <div className="flex flex-wrap items-center gap-3">
                <label className="cms-field-control min-w-52 flex-1 sm:max-w-xs">
                    <FiSearch size={15} className="shrink-0 cms-muted" aria-hidden="true" />
                    <span className="sr-only">Search permissions</span>
                    <input type="search" placeholder="Search permissions…" value={search} onChange={(e) => setSearch(e.target.value)} />
                </label>
                <label className="cms-field-control w-48">
                    <span className="sr-only">Filter by module</span>
                    <select className={selectClasses} value={module} onChange={(e) => setModule(e.target.value)}>
                        <option value="">All modules</option>
                        {Object.entries(data.modules).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                </label>
                <label className="cms-field-control w-48">
                    <span className="sr-only">Filter by role</span>
                    <select className={selectClasses} value={role} onChange={(e) => setRole(e.target.value)}>
                        <option value="">All roles</option>
                        {data.roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </select>
                </label>
            </div>

            {error && <div role="alert" className="flex items-center justify-between gap-3 text-[13px] font-medium text-(--cms-danger)"><span>{error}</span><Button text="Reload" variant="secondary" onClick={() => load()} /></div>}
            {notice && <p role="status" className="text-sm font-semibold text-(--cms-ink)">{notice}</p>}

            <div className="cms-panel overflow-hidden">
                <div className="max-h-[65vh] overflow-auto">
                    <table className="w-full min-w-max border-collapse text-left text-[13px]">
                        <thead>
                            <tr>
                                <th scope="col" className="sticky top-0 left-0 z-20 min-w-48 border-b border-(--cms-line) bg-(--cms-subtle) px-3 py-3 text-xs font-semibold text-(--cms-muted)">Permission</th>
                                {roles.map((r) => <th key={r.value} scope="col" className="sticky top-0 z-10 min-w-28 border-b border-(--cms-line) bg-(--cms-subtle) px-3 py-3 text-center text-xs font-semibold text-(--cms-muted)">{r.label}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            {groups.map((group) => (
                                <Fragment key={group.key}>
                                    <tr><th colSpan={roles.length + 1} scope="colgroup" className="border-b border-(--cms-line) px-3 pt-4 pb-1 text-left text-sm font-bold text-(--cms-ink)"><span className="sticky left-3">{group.label}</span></th></tr>
                                    {group.rows.map((p) => (
                                        <tr key={p.key} className="border-b border-(--cms-line)">
                                            <th scope="row" className="sticky left-0 z-10 bg-(--cms-surface) px-3 py-1.5 text-left font-medium text-(--cms-ink)">{p.label}</th>
                                            {roles.map((r) => <td key={r.value} className="px-3 py-1.5 text-center">{cell(r, p)}</td>)}
                                        </tr>
                                    ))}
                                </Fragment>
                            ))}
                            {!groups.length && <tr><td colSpan={roles.length + 1} className="px-4 py-10 text-center text-(--cms-muted)">No permissions match these filters.</td></tr>}
                        </tbody>
                    </table>
                </div>
            </div>

            <div className="bottom-0 sm:sticky z-20 flex flex-wrap items-center justify-end gap-3 border-t border-(--cms-line) bg-(--cms-surface) p-3">
                <p className="mr-auto text-[13px] text-(--cms-muted)" role="status">{dirty ? `${count} unsaved ${count === 1 ? 'change' : 'changes'}` : 'No unsaved changes'}</p>
                <Button text="Discard changes" variant="secondary" disabled={!dirty || busy} onClick={() => setDraft(toSets(data.refused))} />
                <Button text="Save changes" disabled={!dirty || busy} onClick={() => setConfirming(true)} />
            </div>

            {confirming && (
                <Shell id="matrix-confirm-title" title="Change access" confirmText="Save changes" busy={busy} onConfirm={save} onCancel={() => setConfirming(false)}>
                    <p>This changes what people at <strong>{data.company.name}</strong> can do from their next request. Other companies are not changed.</p>
                    <div className="max-h-64 overflow-y-auto rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-2">
                        {changes.map((c) => (
                            <div key={c.role.value} className="py-1">
                                <p className="font-bold text-(--cms-ink)">{c.role.label}</p>
                                <ul className="list-disc pl-5">
                                    {c.off.map((k) => <li key={k}>Turn off {labelOf(k)}</li>)}
                                    {c.on.map((k) => <li key={k}>Turn back on {labelOf(k)}</li>)}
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
