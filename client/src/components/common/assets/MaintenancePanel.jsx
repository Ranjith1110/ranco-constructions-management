import { useState } from 'react';
import { FiPlus } from 'react-icons/fi';
import Button from '../Button';
import { formatDate, formatINR } from '../projects/projectFormat';
import { useResource } from '../projects/projectHooks';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect } from '../projects/projectUi';
import { assetApi } from './assetApi';
import { MAINTENANCE_NEXT, MAINTENANCE_STATUS, MAINTENANCE_TYPE } from './assetConstants';
import { MaintenanceFormDialog, MaintenanceStatusDialog } from './AssetDialogs';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const MaintenancePanel = ({ projectId, caps, notify }) => {
    useLanguage();
    const [status, setStatus] = useState('');
    const [version, setVersion] = useState(0);
    const [dialog, setDialog] = useState(null);
    const { data, error, loading, reload } = useResource((signal) => assetApi.maintenance({ project_id: projectId, status }, signal), [projectId, status, version]);
    const { data: assetData } = useResource((signal) => (caps.maintain ? assetApi.list({}, signal) : Promise.resolve(null)), [caps.maintain]);
    const refresh = () => { setDialog(null); setVersion((n) => n + 1); };
    const rows = data?.maintenance ?? [];
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
                {caps.maintain && <Button text={tr('assets:MaintenancePanel.addMaintenance')} variant="primary" icon={FiPlus} onClick={() => setDialog({ kind: 'add' })} disabled={!assetData} />}
                <FilterSelect ariaLabel={tr('common:more.tf43653d7')} value={status} onChange={setStatus} className="w-44" options={[{ value: '', label: tr('common:shared.allStatuses') }, ...Object.entries(MAINTENANCE_STATUS).map(([value, s]) => ({ value, label: s.label }))]} />
            </div>
            {error ? <ErrorNotice message={error} onRetry={reload} /> : loading || !data ? <p className="text-[13px] text-(--cms-muted)" role="status">{tr('assets:MaintenancePanel.loadingMaintenance')}</p> : rows.length === 0 ? (
                <EmptyPanel title={tr('assets:MaintenancePanel.noMaintenanceRecords')}>{tr('assets:MaintenancePanel.scheduledServicesRepairsAndBreakdowns')}</EmptyPanel>
            ) : (
                <ul className="flex flex-col gap-2">
                    {rows.map((m) => (
                        <li key={m.id} className="flex flex-col gap-2 rounded-lg border border-(--cms-line) bg-(--cms-surface) p-3">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-(--cms-ink)"><span>{m.asset_name}</span><span className="text-xs font-normal text-(--cms-muted)">{m.asset_code}</span><Badge tone={MAINTENANCE_STATUS[m.status].tone}>{tv(MAINTENANCE_STATUS[m.status].label)}</Badge><Badge>{MAINTENANCE_TYPE[m.maintenance_type]}</Badge>{m.usage_id && <Badge tone="info">{tr('assets:MaintenancePanel.fromUsage')}</Badge>}</p>
                                    <p className="mt-1 break-words text-xs text-(--cms-ink-2)">{m.issue || tr('assets:MaintenancePanel.noIssueDescribed')}</p>
                                    <p className="mt-1 text-xs text-(--cms-muted)">{formatDate(m.maintenance_date)}{m.project_name ? ` · ${m.project_name}` : ''}{m.service_provider ? ` · ${m.service_provider}` : ''}{m.meter_reading != null ? ` · meter ${m.meter_reading}` : ''}</p>
                                </div>
                                <div className="text-end text-xs">
                                    {caps.finance && <p className="tabular-nums text-(--cms-ink-2)">{m.actual_cost != null ? <><span className="font-semibold">{formatINR(m.actual_cost)}</span>{m.posted ? ' · posted' : ''}</> : m.estimated_cost != null ? tr('assets:MaintenancePanel.est', { estimated_cost: formatINR(m.estimated_cost) }) : ''}</p>}
                                    {caps.maintain && MAINTENANCE_NEXT[m.status] && <div className="mt-2"><Button text={tr('assets:MaintenancePanel.updateStatus')} variant="secondary" onClick={() => setDialog({ kind: 'status', record: m })} /></div>}
                                </div>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {dialog?.kind === 'add' && <MaintenanceFormDialog assets={(assetData?.assets ?? []).filter((a) => a.status !== 'retired')} projectId={projectId} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
            {dialog?.kind === 'status' && <MaintenanceStatusDialog record={dialog.record} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
        </div>
    );
};

export default MaintenancePanel;
