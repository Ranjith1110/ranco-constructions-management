import { useEffect, useState } from 'react';
import { request, query } from '../common/apiClient';
import Button from '../common/Button';
import { Badge, ErrorNotice, FilterSelect } from '../common/projects/projectUi';
import { messageOf } from '../common/projects/projectHooks';
import { tr, useLanguage } from '../../i18n';
import { tv } from '../../i18n/values';

// Record-level limits come from the server's own rules. They apply on top of the module permissions and cannot be switched off.
const RECORD_LIMITS = {
    admin: ['Administrator-only areas without a permission below (users, payroll, audit trail, company changes) cannot be switched off.'],
    project_manager: ['Only an administrator can approve change orders, estimates, quotations, stock issues and leave.'],
    site_engineer: ['Sees only the projects assigned to them, and the records inside those projects.', 'No finance figures.'],
    accountant: ['Cannot create or edit projects or clients.'],
    procurement_officer: ['No project finance figures or client invoices.'],
};

const effectiveState = (permission, role, own, inherited, forUser) => {
    if (!permission.roles.includes(role)) return ['neutral', tr('common:more.te50b8085')];
    const view = `${permission.module}.view`;
    if (inherited.has(permission.key) || inherited.has(view)) return ['danger', tr('common:more.tfb1f8c9b')];
    if (own.has(permission.key) || own.has(view)) return ['danger', forUser ? tr('common:more.t97555b6c') : 'Refused'];
    return ['success', 'Allowed'];
};

// Restrictions for one person, on top of their role's. Used as a tab of the All Roles Matrix page.
const IndividualAccess = ({ companyId, onDirtyChange }) => {
    useLanguage();
    const [catalogue, setCatalogue] = useState(null);
    const [role, setRole] = useState('admin');
    const [userId, setUserId] = useState('');
    const [loaded, setLoaded] = useState(null);
    const [draft, setDraft] = useState(new Set());
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [tick, setTick] = useState(0);
    const subject = userId ? `user:${userId}` : `role:${role}`;

    useEffect(() => {
        const controller = new AbortController();
        request(`/permissions/catalogue${query({ company_id: companyId })}`, { signal: controller.signal }).then(setCatalogue, (e) => { if (e.name !== 'AbortError') setError(messageOf(e)); });
        return () => controller.abort();
    }, [tick, companyId]);

    useEffect(() => {
        const controller = new AbortController();
        const params = userId ? { company_id: companyId, user_id: userId } : { company_id: companyId, role };
        request(`/permissions/restrictions${query(params)}`, { signal: controller.signal }).then(
            (r) => { setLoaded({ ...r, key: userId ? `user:${userId}` : `role:${role}` }); setDraft(new Set(r.refused)); setError(''); },
            (e) => { if (e.name !== 'AbortError') setError(messageOf(e)); },
        );
        return () => controller.abort();
    }, [role, userId, tick, companyId]);

    const ready = catalogue && loaded?.key === subject;
    const inherited = new Set(ready ? loaded.inherited : []);
    const saved = new Set(ready ? loaded.refused : []);
    const added = ready ? [...draft].filter((k) => !saved.has(k)).length : 0;
    const removed = ready ? [...saved].filter((k) => !draft.has(k)).length : 0;
    const dirty = added + removed > 0;
    const activeRole = ready ? loaded.subject.role : role;
    const users = catalogue?.users.filter((u) => u.role === role) ?? [];

    useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

    const leave = () => !dirty || window.confirm(tr('superAdmin:IndividualAccess.discardTheChangesYouHave'));
    const toggle = (key) => { setNotice(''); setDraft((d) => { const next = new Set(d); if (next.has(key)) next.delete(key); else next.add(key); return next; }); };
    const save = async () => {
        setBusy(true); setError(''); setNotice('');
        try {
            const r = await request('/permissions/restrictions', { method: 'PUT', body: { company_id: companyId, ...(userId ? { user_id: Number(userId) } : { role }), refused: [...draft] } });
            setLoaded({ ...r, key: subject }); setDraft(new Set(r.refused)); setNotice(tr('superAdmin:IndividualAccess.savedItAppliesToThe')); setTick((t) => t + 1);
        } catch (e) { setError(messageOf(e)); }
        setBusy(false);
    };

    return (
        <div className="flex w-full flex-col gap-4">
            <p className="max-w-3xl text-[13px] text-(--cms-muted)">{tr('superAdmin:IndividualAccess.turnOffActionsForOne')}</p>

            <div className="flex flex-wrap items-center gap-2">
                <FilterSelect ariaLabel={tr('common:more.tc3f104d1')} value={role} onChange={(v) => { if (leave()) { setRole(v); setUserId(''); setNotice(''); } }} options={catalogue?.roles ?? [{ value: role, label: tr('superAdmin:IndividualAccess.admin') }]} />
                <FilterSelect ariaLabel={tr('common:more.t0c9d314d')} value={userId} onChange={(v) => { if (leave()) { setUserId(v); setNotice(''); } }}
                    options={[{ value: '', label: tr('superAdmin:IndividualAccess.everyoneWithThisRole') }, ...users.map((u) => ({ value: String(u.id), label: u.restrictions ? `${u.name} (${u.restrictions} off)` : u.name }))]} />
            </div>

            {error && <ErrorNotice message={error} onRetry={() => setTick((t) => t + 1)} />}
            {notice && <p role="status" className="text-sm font-semibold text-(--cms-ink)">{notice}</p>}

            {RECORD_LIMITS[activeRole] && (
                <div className="cms-panel p-4">
                    <p className="text-sm font-bold text-(--cms-ink)">{tr('superAdmin:IndividualAccess.recordLimitsThatAlwaysApply')}</p>
                    <ul className="mt-1 list-disc ps-5 text-[13px] text-(--cms-muted)">{RECORD_LIMITS[activeRole].map((t) => <li key={t}>{t}</li>)}</ul>
                </div>
            )}

            {!ready ? !error && <p className="text-sm text-(--cms-muted)">{tr('common:shared.loading')}</p> : (
                <>
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                        {Object.entries(catalogue.modules).map(([module, label]) => (
                            <fieldset key={module} className="cms-panel min-w-0 p-4">
                                <legend className="sr-only">{tv(label)}</legend>
                                <p className="text-sm font-bold text-(--cms-ink)" aria-hidden="true">{tv(label)}</p>
                                <ul className="m-0 mt-2 list-none p-0">
                                    {catalogue.permissions.filter((p) => p.module === module).map((p) => {
                                        const inRole = p.roles.includes(activeRole);
                                        const locked = !inRole || inherited.has(p.key);
                                        const [tone, state] = effectiveState(p, activeRole, draft, inherited, Boolean(userId));
                                        return (
                                            <li key={p.key} className="flex items-center gap-3 border-b border-(--cms-line) py-2 last:border-0">
                                                <label className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-3 text-[13px] text-(--cms-ink)">
                                                    <input type="checkbox" className="h-4 w-4 shrink-0" checked={inRole && !inherited.has(p.key) && !draft.has(p.key)} disabled={locked || busy} onChange={() => toggle(p.key)} />
                                                    <span className="min-w-0">{tv(p.label)}</span>
                                                </label>
                                                <Badge tone={tone}>{state}</Badge>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </fieldset>
                        ))}
                    </div>
                    <div className="bottom-0 sm:sticky flex flex-wrap items-center justify-end gap-3 border-t border-(--cms-line) bg-(--cms-surface) p-3">
                        <p className="me-auto text-[13px] text-(--cms-muted)">{dirty ? tr('common:more.t1413b6dd', { added, removed }) : tr('common:shared.noUnsavedChanges')}</p>
                        <Button text={tr('superAdmin:IndividualAccess.undoChanges')} variant="secondary" disabled={!dirty || busy} onClick={() => setDraft(new Set(loaded.refused))} />
                        <Button text={busy ? tr('common:shared.saving') : tr('superAdmin:IndividualAccess.saveAccess')} disabled={!dirty || busy} onClick={save} />
                    </div>
                </>
            )}
        </div>
    );
};

export default IndividualAccess;
