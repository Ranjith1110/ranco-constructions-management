import { formatDate, formatINR } from '../projects/projectFormat';
import { useResource } from '../projects/projectHooks';
import { assetApi } from './assetApi';
import { MAINTENANCE_STATUS, MAINTENANCE_TYPE } from './assetConstants';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

/** Deployment and maintenance history of one asset (the same records the project Equipment tab shows). */
export const AssetHistory = ({ assetId, version }) => {
    useLanguage();
    const { data, error, loading } = useResource((signal) => assetApi.get(assetId, signal), [assetId, version]);
    if (error) return <p className="border-t border-(--cms-line) p-4 text-[13px] text-(--cms-danger)">{error}</p>;
    if (loading || !data) return <p className="border-t border-(--cms-line) p-4 text-[13px] text-(--cms-muted)" role="status">{tr('common:shared.loading')}</p>;
    return (
        <div className="grid grid-cols-1 gap-5 border-t border-(--cms-line) p-4 lg:grid-cols-2">
            <div>
                <h5 className="mb-2 text-xs font-semibold text-(--cms-muted)">{tr('assets:AssetHistory.deploymentHistory', { count: data.deployments.length })}</h5>
                {data.deployments.length === 0 ? <p className="text-xs text-(--cms-muted)">{tr('assets:AssetHistory.neverDeployed')}</p> : (
                    <ul className="flex flex-col gap-1.5">
                        {data.deployments.map((d) => (
                            <li key={d.id} className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-1.5 text-xs text-(--cms-ink-2)">
                                <span className="font-semibold">{d.project_name}</span> · {formatDate(d.deployed_on)} → {d.returned_on ? formatDate(d.returned_on) : 'present'} <span className="text-(--cms-muted)">({tv(d.status)})</span>
                                <span className="block text-(--cms-muted)">{tr('assets:AssetHistory.meter')} <bdi>{d.initial_meter}</bdi>{d.return_meter != null ? ` → ${d.return_meter}` : ''}{d.responsible_name ? ` · ${d.responsible_name}` : ''}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
            <div>
                <h5 className="mb-2 text-xs font-semibold text-(--cms-muted)">{tr('assets:AssetHistory.maintenance', { count: data.maintenance.length })}</h5>
                {data.maintenance.length === 0 ? <p className="text-xs text-(--cms-muted)">{tr('assets:AssetHistory.noMaintenanceRecorded')}</p> : (
                    <ul className="flex flex-col gap-1.5">
                        {data.maintenance.map((m) => (
                            <li key={m.id} className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-1.5 text-xs text-(--cms-ink-2)">
                                <span className="font-semibold">{MAINTENANCE_TYPE[m.maintenance_type]}</span> · {tv(MAINTENANCE_STATUS[m.status].label)} · {formatDate(m.maintenance_date)}{m.actual_cost != null ? ` · ${formatINR(m.actual_cost)}` : ''}
                                {m.issue && <span className="block text-(--cms-muted)">{m.issue}</span>}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
};
