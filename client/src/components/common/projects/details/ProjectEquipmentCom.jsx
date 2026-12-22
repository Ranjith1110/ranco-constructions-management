import { useState } from 'react';
import { FiPlus } from 'react-icons/fi';
import Button from '../../Button';
import { useAuth } from '../../auth/useAuth';
import { assetApi } from '../../assets/assetApi';
import { ASSET_STATUS, OWNERSHIP, RENTAL_UNIT, assetCaps } from '../../assets/assetConstants';
import { DeployDialog, ReturnDialog } from '../../assets/AssetDialogs';
import { AssetHistory } from '../../assets/AssetHistory';
import CostPanel from '../../assets/CostPanel';
import MaintenancePanel from '../../assets/MaintenancePanel';
import UsagePanel from '../../assets/UsagePanel';
import { formatDate, formatINR } from '../projectFormat';
import { useResource } from '../projectHooks';
import { Badge, EmptyPanel, ErrorNotice } from '../projectUi';
import { usePermissions } from '../../permissions/permissionContext';

const Heading = ({ children }) => <h3 className="text-xs font-semibold text-(--cms-muted)">{children}</h3>;

/** Projects -> Equipment. A view over the central asset register: deployments, usage, maintenance and cost are the same records Assets shows. */
const ProjectEquipmentCom = ({ project, caps: projectCaps, notify }) => {
    const { user } = useAuth();
    const { can } = usePermissions();
    const role = assetCaps(user?.role);
    const caps = { ...role, register: false, maintain: role.maintain && can('assets.manage'), deploy: projectCaps.can_manage && can('assets.assign'), review: projectCaps.can_manage && can('assets.approve'), logUsage: projectCaps.can_track && can('assets.record_usage'), reportBreakdown: projectCaps.can_track && can('assets.record_usage'), finance: projectCaps.can_view_finance, pay: projectCaps.can_pay };
    const projectId = project.id;
    const [version, setVersion] = useState(0);
    const [dialog, setDialog] = useState(null);
    const [open, setOpen] = useState(null);
    const { data, error, loading, reload } = useResource((signal) => assetApi.projectEquipment(projectId, signal), [projectId, version]);
    const { data: available } = useResource((signal) => (caps.deploy ? assetApi.list({ status: 'available' }, signal) : Promise.resolve(null)), [caps.deploy, version]);
    const bump = () => setVersion((n) => n + 1);
    const done = () => { setDialog(null); bump(); };
    const equipment = (data?.equipment ?? []).map((d) => ({ asset_id: d.asset_id, label: `${d.asset_name} (${d.asset_code})`, project_id: projectId, project_name: project.name }));
    const summary = data?.summary;
    return (
        <div className="flex flex-col gap-8">
            <section className="flex flex-col gap-3" aria-label="Equipment on this project">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <Heading>On This Project · {data?.equipment.length ?? 0}</Heading>
                    {caps.deploy && <Button text="Deploy equipment" variant="primary" icon={FiPlus} onClick={() => setDialog({ kind: 'pick' })} disabled={!available?.assets.length} />}
                </div>
                {caps.deploy && available && available.assets.length === 0 && <p className="text-xs text-(--cms-muted)">No available assets. Register equipment from the Assets page first.</p>}
                {error ? <ErrorNotice message={error} onRetry={reload} /> : loading || !data ? <p className="text-[13px] text-(--cms-muted)" role="status">Loading equipment…</p> : data.equipment.length === 0 ? (
                    <EmptyPanel title="No equipment deployed">Deploy a registered asset to this project to log usage and track cost.</EmptyPanel>
                ) : (
                    <ul className="flex flex-col gap-2">
                        {data.equipment.map((d) => (
                            <li key={d.id} className="rounded-lg border border-(--cms-line) bg-(--cms-surface)">
                                <div className="flex flex-col gap-3 p-3">
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                        <div className="min-w-0">
                                            <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-(--cms-ink)"><span className="break-words">{d.asset_name}</span><Badge tone={ASSET_STATUS[d.asset_status].tone}>{ASSET_STATUS[d.asset_status].label}</Badge><Badge>{OWNERSHIP[d.ownership]}</Badge></p>
                                            <p className="text-xs text-(--cms-muted)">{d.asset_code} · Deployed {formatDate(d.deployed_on)}{d.expected_return ? ` · due back ${formatDate(d.expected_return)}` : ''}</p>
                                        </div>
                                        <button type="button" aria-expanded={open === d.id} onClick={() => setOpen(open === d.id ? null : d.id)} className="text-xs font-semibold text-primary hover:underline dark:text-(--cms-accent-text)">{open === d.id ? 'Hide asset details' : 'Asset details'}</button>
                                    </div>
                                    <dl className="grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-4">
                                        <div><dt className="text-(--cms-muted)">Hour meter</dt><dd className="font-semibold tabular-nums">{d.hour_meter}</dd></div>
                                        <div><dt className="text-(--cms-muted)">Rental</dt><dd className="font-semibold">{d.ownership === 'owned' ? 'Not applicable' : `${caps.finance && d.rental_rate != null ? formatINR(d.rental_rate) : ''} ${RENTAL_UNIT[d.rental_unit] ?? ''}`.trim()}</dd></div>
                                        {d.ownership !== 'owned' && <div><dt className="text-(--cms-muted)">Fuel</dt><dd className="font-semibold">{d.fuel_included ? 'Included' : 'Billed separately'}</dd></div>}
                                        {caps.finance && d.cost && <div><dt className="text-(--cms-muted)">Calculated cost</dt><dd className="font-semibold tabular-nums">{formatINR(d.cost.total_cost)}</dd></div>}
                                    </dl>
                                    {caps.deploy && <div><Button text="Return from Project" variant="secondary" onClick={() => setDialog({ kind: 'return', asset: { id: d.asset_id, asset_code: d.asset_code } })} /></div>}
                                </div>
                                {open === d.id && <AssetHistory assetId={d.asset_id} version={version} />}
                            </li>
                        ))}
                    </ul>
                )}
                {data?.returned.length > 0 && <p className="text-xs text-(--cms-muted)">Previously on this project: {data.returned.map((d) => `${d.asset_name} (${formatDate(d.deployed_on)} → ${formatDate(d.returned_on)})`).join('; ')}</p>}
                {caps.finance && summary && <p className="text-xs text-(--cms-muted)">Equipment cost: <span className="font-semibold text-(--cms-ink-2)">{formatINR(summary.total_cost)}</span> calculated · {formatINR(summary.posted_amount)} posted to Finance · {formatINR(summary.unposted_amount)} unposted. History is kept after equipment is returned.</p>}
            </section>
            <section className="flex flex-col gap-3" aria-label="Equipment usage"><Heading>Usage log</Heading><UsagePanel projectId={projectId} caps={caps} notify={notify} deployedEquipment={equipment} onChanged={bump} /></section>
            <section className="flex flex-col gap-3" aria-label="Equipment maintenance"><Heading>Maintenance</Heading><MaintenancePanel projectId={projectId} caps={caps} notify={notify} /></section>
            {caps.finance && <section className="flex flex-col gap-3" aria-label="Equipment cost"><Heading>Cost</Heading><CostPanel projectId={projectId} caps={caps} notify={notify} version={version} onChanged={bump} /></section>}
            {dialog?.kind === 'pick' && <PickAsset assets={available?.assets ?? []} projectId={projectId} onClose={() => setDialog(null)} onSaved={done} notify={notify} />}
            {dialog?.kind === 'return' && <ReturnDialog asset={dialog.asset} onClose={() => setDialog(null)} onSaved={done} notify={notify} />}
        </div>
    );
};

const PickAsset = ({ assets, projectId, onClose, onSaved, notify }) => {
    const [asset, setAsset] = useState(null);
    if (asset) return <DeployDialog asset={asset} fixedProjectId={projectId} onClose={onClose} onSaved={onSaved} notify={notify} />;
    return (
        <div className="cms-overlay">
            <div role="dialog" aria-modal="true" aria-labelledby="pick-asset-title" className="cms-dialog relative flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden p-4">
                <h2 id="pick-asset-title" className="mb-3 text-lg font-semibold text-(--cms-ink)">Deploy equipment</h2>
                <ul className="flex flex-col gap-1.5 overflow-y-auto">
                    {assets.map((a) => <li key={a.id}><button type="button" onClick={() => setAsset(a)} className="flex w-full items-center justify-between rounded-lg border border-(--cms-line) px-3 py-2 text-left text-[13px] hover:bg-(--cms-hover)"><span className="font-semibold text-(--cms-ink)">{a.name}</span><span className="text-xs text-(--cms-muted)">{a.asset_code} · {OWNERSHIP[a.ownership]}</span></button></li>)}
                </ul>
                <div className="mt-4 flex justify-end"><Button text="Cancel" variant="secondary" onClick={onClose} /></div>
            </div>
        </div>
    );
};

export default ProjectEquipmentCom;
