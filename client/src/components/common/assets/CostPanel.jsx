import { useState } from 'react';
import Button from '../Button';
import Input from '../Input';
import { formatINR } from '../projects/projectFormat';
import { useResource } from '../projects/projectHooks';
import { Badge, EmptyPanel, ErrorNotice, StatCard } from '../projects/projectUi';
import { assetApi } from './assetApi';
import { OWNERSHIP } from './assetConstants';
import { PostCostsDialog } from './AssetDialogs';

/** Calculated equipment cost (approved usage + completed maintenance only). Posting to Finance is a separate, explicit step. */
const CostPanel = ({ projectId, caps, notify, version: outer = 0, onChanged }) => {
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [version, setVersion] = useState(0);
    const [posting, setPosting] = useState(false);
    const { data, error, loading, reload } = useResource((signal) => assetApi.costs({ project_id: projectId, from, to }, signal), [projectId, from, to, version, outer]);
    if (!caps.finance) return <EmptyPanel title="Restricted">Equipment costs are visible to admins, project managers and accountants.</EmptyPanel>;
    const t = data?.totals;
    return (
        <div className="flex flex-col gap-4">
            <div className="rounded-lg border border-(--cms-warning-line) bg-(--cms-warning-bg) p-3 text-[12px] font-medium text-(--cms-ink-2)">
                Computed from <span className="font-bold">approved usage and completed maintenance only</span>. A calculated cost is not a payment: it counts as project cash outflow only after it is <span className="font-bold">posted to Finance</span>. Owned equipment is charged its actual fuel and maintenance cost, never its purchase price.
            </div>
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap gap-3"><Input label="From" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /><Input label="To" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></div>
                {projectId && caps.pay && t?.unposted_amount > 0 && <Button text={`Post ${formatINR(t.unposted_amount)} to Finance`} variant="primary" onClick={() => setPosting(true)} />}
            </div>
            {error ? <ErrorNotice message={error} onRetry={reload} /> : loading || !data ? <p className="text-[13px] text-(--cms-muted)" role="status">Loading costs…</p> : (
                <>
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                        <StatCard label="Calculated cost" value={formatINR(t.total_cost)} /><StatCard label="Posted to finance" value={formatINR(t.posted_amount)} /><StatCard label="Unposted" value={formatINR(t.unposted_amount)} /><StatCard label="Hours worked" value={String(t.hours_worked)} note={`${t.fuel_litres} L fuel`} />
                    </div>
                    {data.rows.length === 0 ? <EmptyPanel title="No equipment cost yet">Approve usage logs to calculate equipment cost.</EmptyPanel> : (
                        <ul className="flex flex-col gap-3">
                            {data.rows.map((r) => (
                                <li key={`${r.asset_id}-${r.project_id}`} className="cms-panel p-4">
                                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-(--cms-line) pb-3">
                                        <div><h3 className="text-[14px] font-bold text-(--cms-ink)">{r.asset_name}</h3><p className="text-xs text-(--cms-muted)">{r.asset_code} · {OWNERSHIP[r.ownership]}{!projectId ? ` · ${r.project_name}` : ''}</p></div>
                                        <span className="text-xl font-bold tabular-nums text-(--cms-ink)">{formatINR(r.total_cost)}</span>
                                    </div>
                                    <dl className="mt-3 grid grid-cols-2 gap-3 text-[12px] sm:grid-cols-4 lg:grid-cols-5">
                                        {[['Hours worked', r.hours_worked], ['Overtime hours', r.overtime_hours], ['Idle time', r.idle_hours], ['Breakdown time', r.breakdown_hours], ['Fuel consumed', `${r.fuel_litres} L`]].map(([k, val]) => <div key={k}><dt className="text-(--cms-muted)">{k}</dt><dd className="font-semibold tabular-nums">{val}</dd></div>)}
                                        <div><dt className="text-(--cms-muted)">Rental cost</dt><dd className="font-semibold tabular-nums">{formatINR(r.rental_cost)}</dd></div>
                                        <div><dt className="text-(--cms-muted)">Fuel cost</dt><dd className="font-semibold tabular-nums">{r.fuel_included ? <Badge tone="info">Included in rental</Badge> : formatINR(r.fuel_cost)}</dd></div>
                                        <div><dt className="text-(--cms-muted)">Maintenance cost</dt><dd className="font-semibold tabular-nums">{formatINR(r.maintenance_cost)}</dd></div>
                                        <div><dt className="text-(--cms-muted)">Posted</dt><dd className="font-semibold tabular-nums">{formatINR(r.posted_amount)}</dd></div>
                                        <div><dt className="text-(--cms-muted)">Unposted</dt><dd className="font-semibold tabular-nums">{formatINR(r.unposted_amount)}</dd></div>
                                    </dl>
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}
            {posting && <PostCostsDialog projectId={projectId} unposted={t?.unposted_amount ?? 0} onClose={() => setPosting(false)} onSaved={() => { setPosting(false); setVersion((n) => n + 1); onChanged?.(); }} notify={notify} />}
        </div>
    );
};

export default CostPanel;
