import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiEdit2, FiEye, FiKey, FiPower, FiSearch } from 'react-icons/fi';
import Button from '../common/Button';
import { StatusDialog } from '../admin/user/UserDialogs';
import { AdminResetDialog, DetailsDialog } from './AdminDialogs';
import { adminApi } from './superAdminApi';
import { tr, useLanguage } from '../../i18n';
import { activeLocale } from '../../i18n/format';

const PAGE_SIZE = 10;
const dateFormat = { format: (value) => new Intl.DateTimeFormat(activeLocale('en-IN'), { day: 'numeric', month: 'short', year: 'numeric' }).format(value) };
const selectClasses = 'w-full appearance-none bg-transparent text-[12px] font-semibold text-(--cms-ink-2) outline-none cursor-pointer';

const AdminManagementCom = () => {
    useLanguage();
    const navigate = useNavigate();
    const [search, setSearch] = useState('');
    const [debounced, setDebounced] = useState('');
    const [status, setStatus] = useState('');
    const [page, setPage] = useState(1);
    const [data, setData] = useState(null);
    const [loadedKey, setLoadedKey] = useState(null);
    const [error, setError] = useState('');
    const [dialog, setDialog] = useState(null); // { kind, admin }
    const [busy, setBusy] = useState(false);
    const [dialogError, setDialogError] = useState('');
    const [toast, setToast] = useState('');
    const [reload, setReload] = useState(0);
    const queryKey = `${debounced}|${status}|${page}|${reload}`;
    const loading = loadedKey !== queryKey;

    useEffect(() => {
        const timer = setTimeout(() => setDebounced(search.trim()), 300);
        return () => clearTimeout(timer);
    }, [search]);

    useEffect(() => {
        const controller = new AbortController();
        adminApi.list({ search: debounced, status, page, limit: PAGE_SIZE, sort: 'name', order: 'asc' }, controller.signal)
            .then((res) => { setData(res); setError(''); })
            .catch((e) => { if (e.name !== 'AbortError') setError(e.message); })
            .finally(() => { if (!controller.signal.aborted) setLoadedKey(queryKey); });
        return () => controller.abort();
    }, [debounced, status, page, queryKey]);

    const close = () => { setDialog(null); setDialogError(''); setBusy(false); };
    const run = async (action, message) => {
        setBusy(true);
        setDialogError('');
        try {
            await action();
            close();
            setToast(message);
            setReload((n) => n + 1);
            setTimeout(() => setToast(''), 4000);
        } catch (e) {
            setDialogError(e.message);
            setBusy(false);
        }
    };

    const admins = data?.users ?? [];
    const pages = data?.pagination?.pages ?? 1;

    return (
        <div className="cms-page flex w-full flex-col gap-4">
            <div className="cms-feature-header flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <h1 className="text-(--cms-ink)">{tr('superAdmin:AdminManagementCom.adminManagement')}</h1>
                    <p className="mt-1 text-[13px] text-(--cms-muted)">{tr('superAdmin:AdminManagementCom.administratorAccountsAreCreatedAnd')}</p>
                </div>
                <Button text={tr('superAdmin:AdminManagementCom.addAdmin')} variant="primary" onClick={() => navigate('/super-admin/admins/add')} />
            </div>

            <div className="flex flex-wrap items-center gap-3">
                <label className="cms-field-control min-w-52 flex-1 sm:max-w-xs">
                    <FiSearch size={15} className="shrink-0 cms-muted" aria-hidden="true" />
                    <span className="sr-only">{tr('superAdmin:AdminManagementCom.searchAdministrators')}</span>
                    <input type="search" placeholder={tr('superAdmin:AdminManagementCom.searchNameEmailPhone')} value={search} maxLength={100} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
                </label>
                <label className="cms-field-control w-40">
                    <span className="sr-only">{tr('superAdmin:AdminManagementCom.filterByStatus')}</span>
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
                    <span>{error}</span><Button text={tr('common:shared.retry')} variant="secondary" onClick={() => setReload((n) => n + 1)} />
                </div>
            )}

            <div className="cms-panel overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="cms-table-cards w-full min-w-[760px] text-start text-sm" aria-busy={loading}>
                        <thead>
                            <tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">
                                <th className="px-4 py-4">{tr('superAdmin:AdminManagementCom.administrator')}</th>
                                <th className="px-4 py-4">{tr('common:shared.company')}</th>
                                <th className="px-4 py-4">{tr('superAdmin:AdminManagementCom.mobile')}</th>
                                <th className="px-4 py-4">{tr('common:shared.status')}</th>
                                <th className="px-4 py-4">{tr('superAdmin:AdminManagementCom.lastSignIn')}</th>
                                <th className="px-4 py-4 text-end">{tr('common:shared.actions')}</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-(--cms-line)">
                            {admins.map((row) => {
                                const active = row.status === 'active';
                                return (
                                    <tr key={row.id} className="transition-colors hover:bg-(--cms-subtle)">
                                        <td data-label={tr('common:more.t1eda2375')} className="px-4 py-4">
                                            <div className="flex flex-col">
                                                <span className="font-bold text-(--cms-ink)">{row.name}</span>
                                                <span className="text-xs font-medium text-(--cms-muted)">{row.email}</span>
                                            </div>
                                        </td>
                                        <td data-label={tr('common:more.t7a199499')} className="px-4 py-4 text-[12px] font-medium text-(--cms-ink)">{row.company_name ?? '—'}</td>
                                        <td data-label={tr('common:more.tb1d70245')} className="px-4 py-4 text-[12px] text-(--cms-muted)">{row.phone || '—'}</td>
                                        <td data-label={tr('common:more.tbae7d5be')} className="px-4 py-4"><span className="cms-badge" data-tone={active ? 'success' : 'danger'}>{active ? tr('common:shared.active') : tr('common:shared.inactive')}</span></td>
                                        <td data-label={tr('common:more.t2637334f')} className="px-4 py-4 text-[12px] font-medium text-(--cms-muted)">{row.last_login_at ? dateFormat.format(new Date(row.last_login_at)) : tr('superAdmin:AdminManagementCom.never')}</td>
                                        <td data-label={tr('common:more.tc3cd636a')} className="px-4 py-4 text-end">
                                            <div className="flex items-center justify-end gap-1 text-(--cms-muted)">
                                                <button type="button" className="cms-icon-button" title={tr('superAdmin:AdminManagementCom.details')} aria-label={tr('superAdmin:AdminManagementCom.detailsOf', { name: row.name })} onClick={() => setDialog({ kind: 'details', admin: row })}><FiEye size={16} /></button>
                                                <button type="button" className="cms-icon-button" title={tr('common:shared.edit')} aria-label={tr('common:shared.edit2', { name: row.name })} onClick={() => navigate(`/super-admin/admins/${row.id}/edit`)}><FiEdit2 size={16} /></button>
                                                <button type="button" className="cms-icon-button" title={tr('common:shared.resetPassword')} aria-label={tr('superAdmin:AdminManagementCom.resetPasswordOf', { name: row.name })} onClick={() => setDialog({ kind: 'reset', admin: row })}><FiKey size={16} /></button>
                                                <button type="button" className="cms-icon-button" title={active ? tr('common:shared.deactivate') : tr('superAdmin:AdminManagementCom.reactivate')} aria-label={`${active ? tr('common:more.td65ded94') : tr('common:more.tcd28a172')} ${row.name}`} onClick={() => setDialog({ kind: 'status', admin: row })}><FiPower size={16} /></button>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                            {admins.length === 0 && !error && (
                                <tr><td colSpan={6} className="px-4 py-10 text-center text-[13px] text-(--cms-muted)">{loading ? tr('superAdmin:AdminManagementCom.loadingAdministrators') : debounced || status ? tr('superAdmin:AdminManagementCom.noAdministratorsMatchTheseFilters') : tr('superAdmin:AdminManagementCom.noAdministratorsYetAddThe')}</td></tr>
                            )}
                        </tbody>
                    </table>
                </div>
                {pages > 1 && (
                    <div className="flex items-center justify-between border-t border-(--cms-line) px-4 py-3 text-[12px] text-(--cms-muted)">
                        <span>{tr('superAdmin:AdminManagementCom.pageOfAdministrators', { page, pages, total: data.pagination.total })}</span>
                        <div className="flex gap-2">
                            <Button text={tr('common:shared.previous')} variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} />
                            <Button text={tr('common:shared.next')} variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} />
                        </div>
                    </div>
                )}
            </div>

            {dialog?.kind === 'details' && <DetailsDialog admin={dialog.admin} onCancel={close} />}
            {dialog?.kind === 'status' && (
                <StatusDialog user={dialog.admin} busy={busy} error={dialogError} onCancel={close}
                    onConfirm={() => run(() => adminApi.setStatus(dialog.admin.id, dialog.admin.status === 'active' ? 'inactive' : 'active'), dialog.admin.status === 'active' ? tr('common:more.t9cbcea84') : tr('common:more.tfbda0250'))} />
            )}
            {dialog?.kind === 'reset' && (
                <AdminResetDialog admin={dialog.admin} busy={busy} error={dialogError} onCancel={close}
                    onConfirm={(password) => run(() => adminApi.resetPassword(dialog.admin.id, password), tr('common:more.tcd036d4d'))} />
            )}
        </div>
    );
};

export default AdminManagementCom;
