import { useState } from 'react';
import { FiPlus, FiTool } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { formatDate, formatINR } from '../projects/projectFormat';
import { messageOf, useResource } from '../projects/projectHooks';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect } from '../projects/projectUi';
import { assetApi } from './assetApi';
import { USAGE_STATUS } from './assetConstants';
import { MaintenanceFormDialog, ReasonDialog, UsageFormDialog } from './AssetDialogs';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const hours = (n) => (n ? Number(n) : 0);

/** One usage log for both Assets -> Usage and Projects -> Equipment (same records, same service). */
const UsagePanel = ({ projectId, caps, notify, deployedEquipment, onChanged }) => {
    useLanguage();
    const [status, setStatus] = useState('');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [version, setVersion] = useState(0);
    const [dialog, setDialog] = useState(null);
    const [actionError, setActionError] = useState('');
    const { data, error, loading, reload } = useResource((signal) => assetApi.usage({ project_id: projectId, status, from, to }, signal), [projectId, status, from, to, version]);
    const { data: assetData } = useResource((signal) => (deployedEquipment ? Promise.resolve(null) : assetApi.list({ status: 'deployed' }, signal)), [deployedEquipment, version]);
    const equipment = deployedEquipment ?? (assetData?.assets ?? []).filter((a) => a.deployment).map((a) => ({ asset_id: a.id, label: `${a.name} (${a.asset_code})`, project_id: a.deployment.project_id, project_name: a.deployment.project_name }));
    const refresh = () => { setDialog(null); setVersion((n) => n + 1); onChanged?.(); };
    const review = async (u, decision) => {
        setActionError('');
        try { await assetApi.reviewUsage(u.id, decision, { version: u.version }); notify(decision === 'approve' ? tr('assets:UsagePanel.usageApproved') : tr('assets:UsagePanel.usageRejected')); setVersion((n) => n + 1); onChanged?.(); } catch (e) { setActionError(messageOf(e)); }
    };
    const rows = data?.usage ?? [];
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-3">
                {caps.logUsage && <Button text={tr('assets:UsagePanel.logUsage')} variant="primary" icon={FiPlus} onClick={() => setDialog({ kind: 'log' })} disabled={equipment.length === 0} />}
                <Input label={tr('common:shared.from')} type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
                <Input label={tr('common:shared.to')} type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
                <FilterSelect ariaLabel={tr('common:more.tf43653d7')} value={status} onChange={setStatus} className="w-40" options={[{ value: '', label: tr('common:shared.allStatuses') }, ...Object.entries(USAGE_STATUS).map(([value, s]) => ({ value, label: s.label }))]} />
            </div>
            {caps.logUsage && equipment.length === 0 && <p className="text-xs text-(--cms-muted)">{projectId ? tr('assets:msg.noEquipmentProject') : tr('assets:msg.noEquipment')}</p>}
            {actionError && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{actionError}</p>}
            {error ? <ErrorNotice message={error} onRetry={reload} /> : loading || !data ? <p className="text-[13px] text-(--cms-muted)" role="status">{tr('assets:UsagePanel.loadingUsage')}</p> : rows.length === 0 ? (
                <EmptyPanel title={tr('assets:UsagePanel.noUsageLogged')}>{status || from || to ? tr('assets:UsagePanel.noUsageMatchesTheseFilters') : tr('assets:UsagePanel.dailyEquipmentUsageWillAppear')}</EmptyPanel>
            ) : (
                <div className="cms-panel overflow-hidden">
                    <div className="custom-scrollbar overflow-x-auto">
                        <table className="w-full min-w-[56rem] text-start text-sm">
                            <thead>
                                <tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">
                                    <th className="px-4 py-3">{tr('common:shared.date')}</th><th className="px-4 py-3">{tr('common:shared.equipment')}</th>{!projectId && <th className="px-4 py-3">{tr('common:shared.project')}</th>}<th className="px-4 py-3">{tr('assets:UsagePanel.operator')}</th>
                                    <th className="px-4 py-3 text-end">{tr('assets:UsagePanel.hours')}</th><th className="px-4 py-3 text-end">{tr('assets:UsagePanel.idle')}</th><th className="px-4 py-3 text-end">{tr('assets:UsagePanel.breakdown')}</th><th className="px-4 py-3 text-end">{tr('assets:UsagePanel.fuel')}</th>
                                    {caps.finance && <th className="px-4 py-3 text-end">{tr('assets:UsagePanel.cost')}</th>}<th className="px-4 py-3">{tr('common:shared.status')}</th><th className="relative px-4 py-3"><span className="sr-only">{tr('common:shared.actions')}</span></th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-(--cms-line)">
                                {rows.map((u) => (
                                    <tr key={u.id} className="align-top transition-colors hover:bg-(--cms-subtle)">
                                        <td className="px-4 py-3 text-[13px] font-semibold text-(--cms-ink)">{formatDate(u.usage_date)}</td>
                                        <td className="px-4 py-3 text-[13px]"><span className="font-semibold text-(--cms-ink)">{u.asset_name}</span><span className="block text-xs text-(--cms-muted)">{u.asset_code}{u.phase_name ? ` · ${u.phase_name}` : ''}</span></td>
                                        {!projectId && <td className="px-4 py-3 text-[13px] text-(--cms-ink-2)">{u.project_name}</td>}
                                        <td className="px-4 py-3 text-[13px] text-(--cms-ink-2)">{u.operator_name ?? '—'}</td>
                                        <td className="px-4 py-3 text-end text-[13px] font-semibold tabular-nums">{hours(u.hours_worked)}{u.overtime_hours > 0 && <span className="block text-xs font-normal text-(--cms-muted)">OT {u.overtime_hours}</span>}</td>
                                        <td className="px-4 py-3 text-end text-[13px] tabular-nums">{hours(u.idle_hours)}</td>
                                        <td className="px-4 py-3 text-end text-[13px] tabular-nums">{hours(u.breakdown_hours)}
                                            {u.breakdown_hours > 0 && (u.maintenance_id ? <span className="block text-xs text-(--cms-muted)">{tr('assets:UsagePanel.maintenanceLinked')}</span> : caps.reportBreakdown && <button type="button" onClick={() => setDialog({ kind: 'maintenance', usage: u })} className="mt-1 inline-flex items-center gap-1 rounded-md border border-(--cms-danger-line) bg-(--cms-danger-bg) px-2 py-0.5 text-xs font-bold text-(--cms-danger)"><FiTool size={11} /> {tr('assets:UsagePanel.logMaintenance')}</button>)}
                                        </td>
                                        <td className="px-4 py-3 text-end text-[13px] tabular-nums">{hours(u.fuel_litres)} L{caps.finance && u.fuel_cost != null && <span className="block text-xs text-(--cms-muted)">{u.fuel_included ? tr('assets:UsagePanel.includedInRental') : formatINR(u.fuel_cost)}</span>}</td>
                                        {caps.finance && <td className="px-4 py-3 text-end text-[13px] font-semibold tabular-nums">{u.status === 'approved' ? formatINR(u.total_cost) : '—'}{u.posted && <span className="block text-xs font-normal text-(--cms-muted)">{tr('assets:UsagePanel.posted')}</span>}</td>}
                                        <td className="px-4 py-3"><Badge tone={USAGE_STATUS[u.status].tone}>{tv(USAGE_STATUS[u.status].label)}</Badge>{u.status === 'rejected' && u.rejection_reason && <span className="mt-1 block max-w-[12rem] text-xs text-(--cms-muted)">{u.rejection_reason}</span>}</td>
                                        <td className="px-4 py-3">
                                            <div className="flex flex-wrap justify-end gap-2">
                                                {u.status === 'pending' && caps.review && <><Button text={tr('common:shared.approve')} variant="primary" onClick={() => review(u, 'approve')} /><Button text={tr('common:shared.reject')} variant="secondary" onClick={() => setDialog({ kind: 'reject', usage: u })} /></>}
                                                {u.status !== 'approved' && caps.logUsage && <Button text={tr('common:shared.edit')} variant="secondary" onClick={() => setDialog({ kind: 'edit', usage: u })} />}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
            {dialog?.kind === 'log' && <UsageFormDialog equipment={equipment} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
            {dialog?.kind === 'edit' && <UsageFormDialog equipment={equipment} editing={dialog.usage} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
            {dialog?.kind === 'reject' && <ReasonDialog title={tr('assets:UsagePanel.rejectUsage')} label={tr('assets:UsagePanel.reasonForRejection')} confirmText={tr('common:more.t2b03b592')} onClose={() => setDialog(null)} onConfirm={async (reason) => { await assetApi.reviewUsage(dialog.usage.id, 'reject', { reason, version: dialog.usage.version }); notify(tr('assets:UsagePanel.usageRejected')); refresh(); }} />}
            {dialog?.kind === 'maintenance' && <MaintenanceFormDialog assets={[]} usage={dialog.usage} projectId={dialog.usage.project_id} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
        </div>
    );
};

export default UsagePanel;
