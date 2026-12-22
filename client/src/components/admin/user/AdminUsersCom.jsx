import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiEdit2, FiKey, FiPower, FiSearch, FiTrash2, FiUserCheck, FiUsers, FiUserX } from 'react-icons/fi';
import Button from '../../common/Button';
import { useAuth } from '../../common/auth/useAuth';
import { STAFF_ROLE_OPTIONS, roleLabel } from '../../common/roleConfig';
import { DeleteDialog, ResetDialog, RoleDialog, StatusDialog } from './UserDialogs';
import { userApi } from './userApi';

const PAGE_SIZE = 10;
const dateFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const formatDate = (value) => (value ? dateFormat.format(new Date(value)) : 'Never');

const selectClasses = 'w-full appearance-none bg-transparent text-[12px] font-semibold text-(--cms-ink-2) outline-none cursor-pointer';

const AdminUsersCom = () => {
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
        { label: 'Total users', value: stats?.total, icon: FiUsers },
        { label: 'Active', value: stats?.active, icon: FiUserCheck },
        { label: 'Inactive', value: stats?.inactive, icon: FiUserX },
        { label: 'Administrators', value: stats?.by_role?.admin, icon: FiKey },
    ];

    return (
        <div className="cms-page flex w-full flex-col">
            <div className="cms-feature-header flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <h1 className="mt-1 text-(--cms-ink)">Users</h1>
                </div>
                <div className="flex items-center gap-3">
                    <Button text="Add user" variant="primary" onClick={() => navigate('/admin/users/add')} />
                </div>
            </div>

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                {cards.map(({ label, value, icon: Icon }) => (
                    <div key={label} className="cms-panel flex items-start justify-between p-4">
                        <div>
                            <p className="text-xs font-semibold text-(--cms-muted)">{label}</p>
                            <p className="cms-stat-value mt-3 text-2xl font-bold tabular-nums text-(--cms-ink)">{value ?? '—'}</p>
                        </div>
                        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-(--cms-subtle) text-(--cms-muted)"><Icon size={16} aria-hidden="true" /></span>
                    </div>
                ))}
            </div>

            <div className="flex flex-wrap items-center gap-3">
                <label className="cms-field-control min-w-52 flex-1 sm:max-w-xs">
                    <FiSearch size={15} className="shrink-0 cms-muted" aria-hidden="true" />
                    <span className="sr-only">Search users</span>
                    <input type="search" placeholder="Search name, email, phone…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
                </label>
                <label className="cms-field-control w-44">
                    <span className="sr-only">Filter by role</span>
                    <select className={selectClasses} value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }}>
                        <option value="">All roles</option>
                        {STAFF_ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                </label>
                <label className="cms-field-control w-40">
                    <span className="sr-only">Filter by status</span>
                    <select className={selectClasses} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
                        <option value="">All statuses</option>
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                    </select>
                </label>
            </div>

            {toast && <p role="status" className="rounded-lg border border-(--cms-success-line) bg-(--cms-success-bg) px-3 py-2 text-[13px] font-medium text-(--cms-success)">{toast}</p>}
            {error && (
                <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-(--cms-line) bg-(--cms-danger-bg) px-3 py-2 text-[13px] font-medium text-(--cms-danger)">
                    <span>{error}</span><Button text="Retry" variant="secondary" onClick={refresh} />
                </div>
            )}

            <div className="cms-panel overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="cms-table-cards w-full min-w-[820px] text-left text-sm" aria-busy={loading}>
                        <thead>
                            <tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">
                                <th className="px-4 py-4">User</th>
                                <th className="px-4 py-4">Role</th>
                                <th className="px-4 py-4">Status</th>
                                <th className="px-4 py-4">Last sign-in</th>
                                <th className="px-4 py-4 text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-(--cms-line)">
                            {users.map((row) => {
                                const self = row.id === me.id;
                                const active = row.status === 'active';
                                const managed = row.role === 'admin' && !self; // peer administrators belong to the Super Admin
                                return (
                                    <tr key={row.id} className="transition-colors hover:bg-(--cms-subtle)">
                                        <td data-label="User" className="px-4 py-4">
                                            <div className="flex flex-col">
                                                <span className="font-bold text-(--cms-ink)">{row.name}{self && <span className="ms-2 text-xs font-medium text-(--cms-muted)">(you)</span>}</span>
                                                <span className="text-xs font-medium text-(--cms-muted)">{row.email}</span>
                                            </div>
                                        </td>
                                        <td data-label="Role" className="px-4 py-4"><span className="cms-badge" data-tone="info">{roleLabel(row.role)}</span></td>
                                        <td data-label="Status" className="px-4 py-4"><span className="cms-badge" data-tone={active ? 'success' : 'danger'}>{active ? 'Active' : 'Inactive'}</span></td>
                                        <td data-label="Last sign-in" className="px-4 py-4 text-[12px] font-medium text-(--cms-muted)">{formatDate(row.last_login_at)}</td>
                                        <td data-label="Actions" className="px-4 py-4 text-right">
                                            {managed ? <span className="text-xs font-medium text-(--cms-muted)">Managed by Super Admin</span> : (
                                            <div className="flex items-center justify-end gap-1 text-(--cms-muted)">
                                                <button type="button" className="cms-icon-button" title="Edit" aria-label={`Edit ${row.name}`} onClick={() => navigate(`/admin/users/${row.id}/edit`)}><FiEdit2 size={16} /></button>
                                                <button type="button" className="cms-icon-button" title="Change role" aria-label={`Change role of ${row.name}`} disabled={self} onClick={() => setDialog({ kind: 'role', user: row })}><FiUsers size={16} /></button>
                                                <button type="button" className="cms-icon-button" title="Reset password" aria-label={`Reset password of ${row.name}`} disabled={self} onClick={() => setDialog({ kind: 'reset', user: row })}><FiKey size={16} /></button>
                                                <button type="button" className="cms-icon-button hover:!text-(--cms-danger)" title="Delete" aria-label={`Delete ${row.name}`} disabled={self} onClick={() => setDialog({ kind: 'delete', user: row })}><FiTrash2 size={16} /></button>
                                                <button type="button" className="cms-icon-button" title={active ? 'Deactivate' : 'Reactivate'} aria-label={`${active ? 'Deactivate' : 'Reactivate'} ${row.name}`} disabled={self} onClick={() => setDialog({ kind: 'status', user: row })}><FiPower size={16} /></button>
                                            </div>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                            {!loading && users.length === 0 && !error && (
                                <tr><td colSpan={5} className="px-4 py-10 text-center text-[13px] text-(--cms-muted)">No users match these filters.</td></tr>
                            )}
                            {loading && users.length === 0 && (
                                <tr><td colSpan={5} className="px-4 py-10 text-center text-[13px] text-(--cms-muted)">Loading users…</td></tr>
                            )}
                        </tbody>
                    </table>
                </div>
                {pages > 1 && (
                    <div className="flex items-center justify-between border-t border-(--cms-line) px-4 py-3 text-[12px] text-(--cms-muted)">
                        <span>Page {page} of {pages} · {data.pagination.total} users</span>
                        <div className="flex gap-2">
                            <Button text="Previous" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} />
                            <Button text="Next" variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} />
                        </div>
                    </div>
                )}
            </div>

            {dialog?.kind === 'status' && (
                <StatusDialog user={dialog.user} busy={busy} error={dialogError} onCancel={closeDialog}
                    onConfirm={() => run(() => userApi.setStatus(dialog.user.id, dialog.user.status === 'active' ? 'inactive' : 'active'), dialog.user.status === 'active' ? 'Account deactivated.' : 'Account reactivated.')} />
            )}
            {dialog?.kind === 'delete' && (
                <DeleteDialog user={dialog.user} busy={busy} error={dialogError} onCancel={closeDialog}
                    onConfirm={() => run(async () => {
                        await userApi.remove(dialog.user.id);
                        // Gone from the table at once; step back a page if that emptied the last one. Filters stay as they are.
                        setData((current) => current && { ...current, users: current.users.filter((u) => u.id !== dialog.user.id) });
                        if (users.length === 1 && page > 1) setPage((p) => p - 1);
                    }, 'User deleted successfully.')} />
            )}
            {dialog?.kind === 'role' && (
                <RoleDialog user={dialog.user} busy={busy} error={dialogError} onCancel={closeDialog}
                    onConfirm={(next) => run(() => userApi.setRole(dialog.user.id, next), 'Role updated.')} />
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
