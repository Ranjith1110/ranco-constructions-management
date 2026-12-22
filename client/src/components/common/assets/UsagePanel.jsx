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

const hours = (n) => (n ? Number(n) : 0);

/** One usage log for both Assets -> Usage and Projects -> Equipment (same records, same service). */
const UsagePanel = ({ projectId, caps, notify, deployedEquipment, onChanged }) => {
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
        try { await assetApi.reviewUsage(u.id, decision, { version: u.version }); notify(decision === 'approve' ? 'Usage approved' : 'Usage rejected'); setVersion((n) => n + 1); onChanged?.(); } catch (e) { setActionError(messageOf(e)); }
    };
    const rows = data?.usage ?? [];
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-3">
                {caps.logUsage && <Button text="Log usage" variant="primary" icon={FiPlus} onClick={() => setDialog({ kind: 'log' })} disabled={equipment.length === 0} />}
                <Input label="From" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
                <Input label="To" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
                <FilterSelect ariaLabel="Filter by status" value={status} onChange={setStatus} className="w-40" options={[{ value: '', label: 'All statuses' }, ...Object.entries(USAGE_STATUS).map(([value, s]) => ({ value, label: s.label }))]} />
            </div>
            {caps.logUsage && equipment.length === 0 && <p className="text-xs text-(--cms-muted)">No equipment is deployed{projectId ? ' to this project' : ''} yet. Deploy an asset from the Register to log usage.</p>}
            {actionError && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{actionError}</p>}
            {error ? <ErrorNotice message={error} onRetry={reload} /> : loading || !data ? <p className="text-[13px] text-(--cms-muted)" role="status">Loading usage…</p> : rows.length === 0 ? (
                <EmptyPanel title="No usage logged">{status || from || to ? 'No usage matches these filters.' : 'Daily equipment usage will appear here.'}</EmptyPanel>
            ) : (
                <div className="cms-panel overflow-hidden">
                    <div className="custom-scrollbar overflow-x-auto">
                        <table className="w-full min-w-[56rem] text-left text-sm">
                            <thead>
                                <tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">
                                    <th className="px-4 py-3">Date</th><th className="px-4 py-3">Equipment</th>{!projectId && <th className="px-4 py-3">Project</th>}<th className="px-4 py-3">Operator</th>
                                    <th className="px-4 py-3 text-right">Hours</th><th className="px-4 py-3 text-right">Idle</th><th className="px-4 py-3 text-right">Breakdown</th><th className="px-4 py-3 text-right">Fuel</th>
                                    {caps.finance && <th className="px-4 py-3 text-right">Cost</th>}<th className="px-4 py-3">Status</th><th className="relative px-4 py-3"><span className="sr-only">Actions</span></th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-(--cms-line)">
                                {rows.map((u) => (
                                    <tr key={u.id} className="align-top transition-colors hover:bg-(--cms-subtle)">
                                        <td className="px-4 py-3 text-[13px] font-semibold text-(--cms-ink)">{formatDate(u.usage_date)}</td>
                                        <td className="px-4 py-3 text-[13px]"><span className="font-semibold text-(--cms-ink)">{u.asset_name}</span><span className="block text-xs text-(--cms-muted)">{u.asset_code}{u.phase_name ? ` · ${u.phase_name}` : ''}</span></td>
                                        {!projectId && <td className="px-4 py-3 text-[13px] text-(--cms-ink-2)">{u.project_name}</td>}
                                        <td className="px-4 py-3 text-[13px] text-(--cms-ink-2)">{u.operator_name ?? '—'}</td>
                                        <td className="px-4 py-3 text-right text-[13px] font-semibold tabular-nums">{hours(u.hours_worked)}{u.overtime_hours > 0 && <span className="block text-xs font-normal text-(--cms-muted)">OT {u.overtime_hours}</span>}</td>
                                        <td className="px-4 py-3 text-right text-[13px] tabular-nums">{hours(u.idle_hours)}</td>
                                        <td className="px-4 py-3 text-right text-[13px] tabular-nums">{hours(u.breakdown_hours)}
                                            {u.breakdown_hours > 0 && (u.maintenance_id ? <span className="block text-xs text-(--cms-muted)">Maintenance linked</span> : caps.reportBreakdown && <button type="button" onClick={() => setDialog({ kind: 'maintenance', usage: u })} className="mt-1 inline-flex items-center gap-1 rounded-md border border-(--cms-danger-line) bg-(--cms-danger-bg) px-2 py-0.5 text-xs font-bold text-(--cms-danger)"><FiTool size={11} /> Log maintenance</button>)}
                                        </td>
                                        <td className="px-4 py-3 text-right text-[13px] tabular-nums">{hours(u.fuel_litres)} L{caps.finance && u.fuel_cost != null && <span className="block text-xs text-(--cms-muted)">{u.fuel_included ? 'Included in rental' : formatINR(u.fuel_cost)}</span>}</td>
                                        {caps.finance && <td className="px-4 py-3 text-right text-[13px] font-semibold tabular-nums">{u.status === 'approved' ? formatINR(u.total_cost) : '—'}{u.posted && <span className="block text-xs font-normal text-(--cms-muted)">Posted</span>}</td>}
                                        <td className="px-4 py-3"><Badge tone={USAGE_STATUS[u.status].tone}>{USAGE_STATUS[u.status].label}</Badge>{u.status === 'rejected' && u.rejection_reason && <span className="mt-1 block max-w-[12rem] text-xs text-(--cms-muted)">{u.rejection_reason}</span>}</td>
                                        <td className="px-4 py-3">
                                            <div className="flex flex-wrap justify-end gap-2">
                                                {u.status === 'pending' && caps.review && <><Button text="Approve" variant="primary" onClick={() => review(u, 'approve')} /><Button text="Reject" variant="secondary" onClick={() => setDialog({ kind: 'reject', usage: u })} /></>}
                                                {u.status !== 'approved' && caps.logUsage && <Button text="Edit" variant="secondary" onClick={() => setDialog({ kind: 'edit', usage: u })} />}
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
            {dialog?.kind === 'reject' && <ReasonDialog title="Reject usage" label="Reason for rejection" confirmText="Reject" onClose={() => setDialog(null)} onConfirm={async (reason) => { await assetApi.reviewUsage(dialog.usage.id, 'reject', { reason, version: dialog.usage.version }); notify('Usage rejected'); refresh(); }} />}
            {dialog?.kind === 'maintenance' && <MaintenanceFormDialog assets={[]} usage={dialog.usage} projectId={dialog.usage.project_id} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
        </div>
    );
};

export default UsagePanel;
