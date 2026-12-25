import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiEdit2, FiKey, FiPower, FiSearch, FiTrash2, FiUserCheck, FiUsers, FiUserX } from 'react-icons/fi';
import Button from '../../common/Button';
import { useAuth } from '../../common/auth/useAuth';
import { STAFF_ROLE_OPTIONS, roleLabel } from '../../common/roleConfig';
import { DeleteDialog, ResetDialog, RoleDialog, StatusDialog } from './UserDialogs';
import { userApi } from './userApi';
import { tr, useLanguage } from '../../../i18n';
import { activeLocale } from '../../../i18n/format';
import { tv } from '../../../i18n/values';

const PAGE_SIZE = 10;
const dateFormat = { format: (value) => new Intl.DateTimeFormat(activeLocale('en-IN'), { day: 'numeric', month: 'short', year: 'numeric' }).format(value) };
const formatDate = (value) => (value ? dateFormat.format(new Date(value)) : 'Never');

const selectClasses = 'w-full appearance-none bg-transparent text-[12px] font-semibold text-(--cms-ink-2) outline-none cursor-pointer';

const AdminUsersCom = () => {
    useLanguage();
    const navigate = useNavigate();
    const { user: me } = useAuth();
    const [search, setSearch] = useState('');
    const [debounced, setDebounced] = useState('');
    const [role, setRole] = useState('');
    const [status, setStatus] = useState('');
    const [page, setPage] = useState(1);
    const [data, setData] = useState(null);
    const [stats, setStats] = useState(null);
    const [loadedKey, setLoadedKey] = useState(null);
    const [error, setError] = useState('');
    const [dialog, setDialog] = useState(null); // { kind, user }
    const [busy, setBusy] = useState(false);
    const [dialogError, setDialogError] = useState('');
    const [temporary, setTemporary] = useState('');
    const [toast, setToast] = useState('');
    const [reload, setReload] = useState(0);
    const first = useRef(true);
    const queryKey = `${debounced}|${role}|${status}|${page}|${reload}`;
    const loading = loadedKey !== queryKey;

    useEffect(() => {
        const timer = setTimeout(() => setDebounced(search.trim()), first.current ? 0 : 300);
        first.current = false;
        return () => clearTimeout(timer);
    }, [search]);

    useEffect(() => {
        const controller = new AbortController();
        userApi.list({ search: debounced, role, status, page, limit: PAGE_SIZE, sort: 'name', order: 'asc' }, controller.signal)
            .then((res) => { setData(res); setError(''); })
            .catch((e) => { if (e.name !== 'AbortError') setError(e.message); })
            .finally(() => { if (!controller.signal.aborted) setLoadedKey(queryKey); });
        userApi.statistics(controller.signal).then(setStats).catch(() => {});
        return () => controller.abort();
    }, [debounced, role, status, page, reload, queryKey]);

    const refresh = useCallback(() => setReload((n) => n + 1), []);
    const closeDialog = () => { setDialog(null); setDialogError(''); setTemporary(''); setBusy(false); };
    const done = (message) => { closeDialog(); setToast(message); refresh(); setTimeout(() => setToast(''), 4000); };

    const run = async (action, message) => {
        setBusy(true);
        setDialogError('');
        try { await action(); done(message); } catch (e) { setDialogError(e.message); setBusy(false); if (e.code === 'STALE_USER') refresh(); }
    };

    const users = data?.users ?? [];
    const pages = data?.pagination?.pages ?? 1;
    const cards = [
        { label: tr('users:AdminUsersCom.totalUsers'), value: stats?.total, icon: FiUsers },
        { label: tr('common:shared.active'), value: stats?.active, icon: FiUserCheck },
        { label: tr('common:shared.inactive'), value: stats?.inactive, icon: FiUserX },
        { label: tr('users:AdminUsersCom.administrators'), value: stats?.by_role?.admin, icon: FiKey },
    ];

    return (
        <div className="cms-page flex w-full flex-col">
            <div className="cms-feature-header flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <h1 className="mt-1 text-(--cms-ink)">{tr('users:AdminUsersCom.users')}</h1>
                </div>
                <div className="flex items-center gap-3">
                    <Button text={tr('users:AdminUsersCom.addUser')} variant="primary" onClick={() => navigate('/admin/users/add')} />
                </div>
            </div>

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                {cards.map(({ label, value, icon: Icon }) => (
                    <div key={label} className="cms-panel flex items-start justify-between p-4">
                        <div>
                            <p className="text-xs font-semibold text-(--cms-muted)">{tv(label)}</p>
                            <p className="cms-stat-value mt-3 text-2xl font-bold tabular-nums text-(--cms-ink)">{value ?? '—'}</p>
                        </div>
                        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-(--cms-subtle) text-(--cms-muted)"><Icon size={16} aria-hidden="true" /></span>
                    </div>
                ))}
            </div>

            <div className="flex flex-wrap items-center gap-3">
                <label className="cms-field-control min-w-52 flex-1 sm:max-w-xs">
                    <FiSearch size={15} className="shrink-0 cms-muted" aria-hidden="true" />
                    <span className="sr-only">{tr('users:AdminUsersCom.searchUsers')}</span>
                    <input type="search" placeholder={tr('users:AdminUsersCom.searchNameEmailPhone')} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
                </label>
                <label className="cms-field-control w-44">
                    <span className="sr-only">{tr('users:AdminUsersCom.filterByRole')}</span>
                    <select className={selectClasses} value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }}>
                        <option value="">{tr('common:shared.allRoles')}</option>
                        {STAFF_ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{tv(o.label)}</option>)}
                    </select>
                </label>
                <label className="cms-field-control w-40">
                    <span className="sr-only">{tr('users:AdminUsersCom.filterByStatus')}</span>
                    <select className={selectClasses} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
                        <option value="">{tr('common:shared.allStatuses')}</option>
                        <option value="active">{tr('common:shared.active')}</option>
                        <option value="inactive">{tr('common:shared.inactive')}</option>
                    </select>
                </label>
            </div>

            {toast && <p role="status" className="rounded-lg border border-(--cms-success-line) bg-(--cms-success-bg) px-3 py-2 text-[13px] font-medium text-(--cms-success)">{toast}</p>}
            {error && (
                <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-(--cms-line) bg-(--cms-danger-bg) px-3 py-2 text-[13px] font-medium text-(--cms-danger)">
                    <span>{error}</span><Button text={tr('common:shared.retry')} variant="secondary" onClick={refresh} />
                </div>
            )}

            <div className="cms-panel overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="cms-table-cards w-full min-w-[820px] text-start text-sm" aria-busy={loading}>
                        <thead>
                            <tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">
                                <th className="px-4 py-4">{tr('users:AdminUsersCom.user')}</th>
                                <th className="px-4 py-4">{tr('common:shared.role')}</th>
                                <th className="px-4 py-4">{tr('common:shared.status')}</th>
                                <th className="px-4 py-4">{tr('users:AdminUsersCom.lastSignIn')}</th>
                                <th className="px-4 py-4 text-end">{tr('common:shared.actions')}</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-(--cms-line)">
                            {users.map((row) => {
                                const self = row.id === me.id;
                                const active = row.status === 'active';
                                const managed = row.role === 'admin' && !self; // peer administrators belong to the Super Admin
                                return (
                                    <tr key={row.id} className="transition-colors hover:bg-(--cms-subtle)">
                                        <td data-label={tr('common:more.t9f8a2389')} className="px-4 py-4">
                                            <div className="flex flex-col">
                                                <span className="font-bold text-(--cms-ink)">{row.name}{self && <span className="ms-2 text-xs font-medium text-(--cms-muted)">{tr('users:AdminUsersCom.you')}</span>}</span>
                                                <span className="text-xs font-medium text-(--cms-muted)">{row.email}</span>
                                            </div>
                                        </td>
                                        <td data-label={tr('common:more.tc3f104d1')} className="px-4 py-4"><span className="cms-badge" data-tone="info">{roleLabel(row.role)}</span></td>
                                        <td data-label={tr('common:more.tbae7d5be')} className="px-4 py-4"><span className="cms-badge" data-tone={active ? 'success' : 'danger'}>{active ? tr('common:shared.active') : tr('common:shared.inactive')}</span></td>
                                        <td data-label={tr('common:more.t2637334f')} className="px-4 py-4 text-[12px] font-medium text-(--cms-muted)">{formatDate(row.last_login_at)}</td>
                                        <td data-label={tr('common:more.tc3cd636a')} className="px-4 py-4 text-end">
                                            {managed ? <span className="text-xs font-medium text-(--cms-muted)">{tr('users:AdminUsersCom.managedBySuperAdmin')}</span> : (
                                            <div className="flex items-center justify-end gap-1 text-(--cms-muted)">
                                                <button type="button" className="cms-icon-button" title={tr('common:shared.edit')} aria-label={tr('common:shared.edit2', { name: row.name })} onClick={() => navigate(`/admin/users/${row.id}/edit`)}><FiEdit2 size={16} /></button>
                                                <button type="button" className="cms-icon-button" title={tr('users:AdminUsersCom.changeRole')} aria-label={tr('users:AdminUsersCom.changeRoleOf', { name: row.name })} disabled={self} onClick={() => setDialog({ kind: 'role', user: row })}><FiUsers size={16} /></button>
                                                <button type="button" className="cms-icon-button" title={tr('common:shared.resetPassword')} aria-label={tr('users:AdminUsersCom.resetPasswordOf', { name: row.name })} disabled={self} onClick={() => setDialog({ kind: 'reset', user: row })}><FiKey size={16} /></button>
                                                <button type="button" className="cms-icon-button hover:!text-(--cms-danger)" title={tr('common:shared.delete')} aria-label={tr('common:shared.delete2', { name: row.name })} disabled={self} onClick={() => setDialog({ kind: 'delete', user: row })}><FiTrash2 size={16} /></button>
                                                <button type="button" className="cms-icon-button" title={active ? tr('common:shared.deactivate') : tr('users:AdminUsersCom.reactivate')} aria-label={`${active ? tr('common:more.td65ded94') : tr('common:more.tcd28a172')} ${row.name}`} disabled={self} onClick={() => setDialog({ kind: 'status', user: row })}><FiPower size={16} /></button>
                                            </div>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                            {!loading && users.length === 0 && !error && (
                                <tr><td colSpan={5} className="px-4 py-10 text-center text-[13px] text-(--cms-muted)">{tr('users:AdminUsersCom.noUsersMatchTheseFilters')}</td></tr>
                            )}
                            {loading && users.length === 0 && (
                                <tr><td colSpan={5} className="px-4 py-10 text-center text-[13px] text-(--cms-muted)">{tr('users:AdminUsersCom.loadingUsers')}</td></tr>
                            )}
                        </tbody>
                    </table>
                </div>
                {pages > 1 && (
                    <div className="flex items-center justify-between border-t border-(--cms-line) px-4 py-3 text-[12px] text-(--cms-muted)">
                        <span>{tr('users:AdminUsersCom.pageOfUsers', { page, pages, total: data.pagination.total })}</span>
                        <div className="flex gap-2">
                            <Button text={tr('common:shared.previous')} variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} />
                            <Button text={tr('common:shared.next')} variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} />
                        </div>
                    </div>
                )}
            </div>

            {dialog?.kind === 'status' && (
                <StatusDialog user={dialog.user} busy={busy} error={dialogError} onCancel={closeDialog}
                    onConfirm={() => run(() => userApi.setStatus(dialog.user.id, dialog.user.status === 'active' ? 'inactive' : 'active'), dialog.user.status === 'active' ? tr('common:more.t9cbcea84') : tr('common:more.tfbda0250'))} />
            )}
            {dialog?.kind === 'delete' && (
                <DeleteDialog user={dialog.user} busy={busy} error={dialogError} onCancel={closeDialog}
                    onConfirm={() => run(async () => {
                        await userApi.remove(dialog.user.id);
                        // Gone from the table at once; step back a page if that emptied the last one. Filters stay as they are.
                        setData((current) => current && { ...current, users: current.users.filter((u) => u.id !== dialog.user.id) });
                        if (users.length === 1 && page > 1) setPage((p) => p - 1);
                    }, tr('common:more.t290eb4d9'))} />
            )}
            {dialog?.kind === 'role' && (
                <RoleDialog user={dialog.user} busy={busy} error={dialogError} onCancel={closeDialog}
                    onConfirm={(next) => run(() => userApi.setRole(dialog.user.id, next), tr('common:more.t67902696'))} />
            )}
            {dialog?.kind === 'reset' && (
                <ResetDialog user={dialog.user} busy={busy} error={dialogError} temporary={temporary} onCancel={() => { closeDialog(); }}
                    onConfirm={async () => {
                        setBusy(true); setDialogError('');
                        try { const res = await userApi.resetPassword(dialog.user.id); setTemporary(res.temporary_password); refresh(); } catch (e) { setDialogError(e.message); }
                        setBusy(false);
                    }} />
            )}
        </div>
    );
};

export default AdminUsersCom;
