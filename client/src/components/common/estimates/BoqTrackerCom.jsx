import { useNavigate, useParams } from 'react-router-dom';
import { FiArrowLeft } from 'react-icons/fi';
import { PersonaLine } from '../RolePersona';
import { useRolePath } from '../roleContext';
import { useResource } from '../projects/projectHooks';
import { EmptyPanel, ErrorNotice, StatCard } from '../projects/projectUi';
import { estimateApi } from './estimateApi';
import { INR } from './estimateFormat';

// Project BOQ Tracker: planned BOQ values against project actuals. Estimated work value is progress-based, not an invoice or revenue.
const BoqTrackerCom = () => {
    const { id } = useParams();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { data, error, loading, reload } = useResource((signal) => estimateApi.tracker(id, signal), [id]);
    const t = data?.totals;
    return (
        <div className="cms-page flex w-full flex-col">
            <div className="cms-feature-header">
                <button type="button" onClick={() => navigate(rolePath(`/projects/${id}`))} className="mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold text-(--cms-muted) hover:text-(--cms-ink)"><FiArrowLeft size={14} /> Back to project</button>
                <h1 className="text-(--cms-ink)">BOQ Tracker{data?.project ? ` · ${data.project.name}` : ''}</h1><PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" />
            </div>
            {error ? <ErrorNotice message={error} onRetry={reload} /> : loading && !data ? <div className="cms-panel h-24 animate-pulse" aria-busy="true" /> : data && !data.estimate ? (
                <EmptyPanel title="No converted estimate">This project has no converted estimate, so there is no BOQ to track. Convert an approved estimate to start tracking.</EmptyPanel>
            ) : data && (
                <>
                    <p className="mb-3 text-[13px] text-(--cms-muted)">Estimate {data.estimate.estimate_no} · baseline quoted {INR(data.estimate.baseline_quoted)} · tax {INR(data.estimate.baseline_tax)} · cost budget {INR(data.estimate.baseline_cost)}</p>
                    <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><StatCard label="Quoted value" value={INR(t.quoted_value)} /><StatCard label="Cost budget" value={INR(t.cost_budget)} /><StatCard label="Actual cost" value={INR(t.actual_cost)} /><StatCard label="Remaining cost budget" value={INR(t.remaining_cost_budget)} /><StatCard label="Estimated work value" value={INR(t.estimated_work_value)} /></div>
                    <div className="cms-panel mb-4 overflow-hidden">
                        {data.phases.length === 0 ? <EmptyPanel title="No project phases">Add phases to the project and link BOQ scopes to them to see phase-wise tracking.</EmptyPanel> : (
                            <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-[13px]"><thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-4 py-2">Phase</th><th className="px-2 py-2">Scopes</th><th className="px-2 py-2 text-right">Quoted</th><th className="px-2 py-2 text-right">Cost budget</th><th className="px-2 py-2 text-right">Actual</th><th className="px-2 py-2 text-right">Remaining</th><th className="px-2 py-2 text-right">Progress</th><th className="px-2 py-2 text-right">Work value</th><th className="px-4 py-2 text-right">Received</th></tr></thead>
                                <tbody>{data.phases.map((p) => <tr key={p.phase_id} className="border-b border-(--cms-line) last:border-0"><td className="px-4 py-2 font-semibold">{p.phase_name}</td><td className="px-2 py-2">{p.scopes.map((s) => s.title).join(', ') || '—'}</td><td className="px-2 py-2 text-right tabular-nums">{INR(p.quoted_value)}</td><td className="px-2 py-2 text-right tabular-nums">{INR(p.cost_budget)}</td><td className="px-2 py-2 text-right tabular-nums">{INR(p.actual_cost)}</td><td className="px-2 py-2 text-right tabular-nums">{INR(p.remaining_cost_budget)}</td><td className="px-2 py-2 text-right">{p.progress_pct}%</td><td className="px-2 py-2 text-right tabular-nums">{INR(p.estimated_work_value)}</td><td className="px-4 py-2 text-right tabular-nums">{INR(p.client_payments_received)}</td></tr>)}</tbody></table></div>)}
                    </div>
                    <div className="cms-panel flex flex-col gap-1 p-4 text-[13px]"><h2 className="text-sm font-bold text-(--cms-ink)">Not mapped to a phase</h2>
                        <p>{data.unmapped_scopes.count} {data.unmapped_scopes.count === 1 ? "scope" : "scopes"} · quoted {INR(data.unmapped_scopes.quoted_value)} · cost budget {INR(data.unmapped_scopes.cost_budget)}</p>
                        <p>Unallocated expenses {INR(data.unallocated.expenses)} · unallocated client payments {INR(data.unallocated.client_payments)}</p><p className="text-(--cms-muted)">{data.unallocated.note}</p>
                        <p>Pending revisions: {data.pending_revisions}{data.unlinked_approved_revisions ? ` · approved revisions without a change order: ${data.unlinked_approved_revisions}` : ''}</p>
                        {Object.values(data.definitions).map((x) => <p key={x} className="text-xs text-(--cms-muted)">{x}</p>)}</div>
                </>
            )}
        </div>
    );
};
export default BoqTrackerCom;
