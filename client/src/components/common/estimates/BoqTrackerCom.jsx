import { useNavigate, useParams } from 'react-router-dom';
import { FiArrowLeft } from 'react-icons/fi';
import { PersonaLine } from '../RolePersona';
import { useRolePath } from '../roleContext';
import { useResource } from '../projects/projectHooks';
import { EmptyPanel, ErrorNotice, StatCard } from '../projects/projectUi';
import { estimateApi } from './estimateApi';
import { INR } from './estimateFormat';
import { tr, useLanguage } from '../../../i18n';

// Project BOQ Tracker: planned BOQ values against project actuals. Estimated work value is progress-based, not an invoice or revenue.
const BoqTrackerCom = () => {
    useLanguage();
    const { id } = useParams();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { data, error, loading, reload } = useResource((signal) => estimateApi.tracker(id, signal), [id]);
    const t = data?.totals;
    return (
        <div className="cms-page flex w-full flex-col">
            <div className="cms-feature-header">
                <button type="button" onClick={() => navigate(rolePath(`/projects/${id}`))} className="mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold text-(--cms-muted) hover:text-(--cms-ink)"><FiArrowLeft size={14} className="rtl:-scale-x-100" /> {tr('common:shared.backToProject')}</button>
                <h1 className="text-(--cms-ink)">{tr('estimates:BoqTrackerCom.boqTracker')}{data?.project ? ` · ${data.project.name}` : ''}</h1><PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" />
            </div>
            {error ? <ErrorNotice message={error} onRetry={reload} /> : loading && !data ? <div className="cms-panel h-24 animate-pulse" aria-busy="true" /> : data && !data.estimate ? (
                <EmptyPanel title={tr('estimates:BoqTrackerCom.noConvertedEstimate')}>{tr('estimates:BoqTrackerCom.thisProjectHasNoConverted')}</EmptyPanel>
            ) : data && (
                <>
                    <p className="mb-3 text-[13px] text-(--cms-muted)">{tr('estimates:BoqTrackerCom.estimateBaselineQuotedTaxCost', { estimate_no: data.estimate.estimate_no, baseline_quoted: INR(data.estimate.baseline_quoted), baseline_tax: INR(data.estimate.baseline_tax), baseline_cost: INR(data.estimate.baseline_cost) })}</p>
                    <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><StatCard label={tr('estimates:BoqTrackerCom.quotedValue')} value={INR(t.quoted_value)} /><StatCard label={tr('estimates:BoqTrackerCom.costBudget')} value={INR(t.cost_budget)} /><StatCard label={tr('estimates:BoqTrackerCom.actualCost')} value={INR(t.actual_cost)} /><StatCard label={tr('estimates:BoqTrackerCom.remainingCostBudget')} value={INR(t.remaining_cost_budget)} /><StatCard label={tr('estimates:BoqTrackerCom.estimatedWorkValue')} value={INR(t.estimated_work_value)} /></div>
                    <div className="cms-panel mb-4 overflow-hidden">
                        {data.phases.length === 0 ? <EmptyPanel title={tr('estimates:BoqTrackerCom.noProjectPhases')}>{tr('estimates:BoqTrackerCom.addPhasesToTheProject')}</EmptyPanel> : (
                            <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-start text-[13px]"><thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-4 py-2">{tr('common:shared.phase')}</th><th className="px-2 py-2">{tr('estimates:BoqTrackerCom.scopes')}</th><th className="px-2 py-2 text-end">{tr('estimates:BoqTrackerCom.quoted')}</th><th className="px-2 py-2 text-end">{tr('estimates:BoqTrackerCom.costBudget')}</th><th className="px-2 py-2 text-end">{tr('estimates:BoqTrackerCom.actual')}</th><th className="px-2 py-2 text-end">{tr('common:shared.remaining')}</th><th className="px-2 py-2 text-end">{tr('estimates:BoqTrackerCom.progress')}</th><th className="px-2 py-2 text-end">{tr('estimates:BoqTrackerCom.workValue')}</th><th className="px-4 py-2 text-end">{tr('common:shared.received')}</th></tr></thead>
                                <tbody>{data.phases.map((p) => <tr key={p.phase_id} className="border-b border-(--cms-line) last:border-0"><td className="px-4 py-2 font-semibold">{p.phase_name}</td><td className="px-2 py-2">{p.scopes.map((s) => s.title).join(', ') || '—'}</td><td className="px-2 py-2 text-end tabular-nums">{INR(p.quoted_value)}</td><td className="px-2 py-2 text-end tabular-nums">{INR(p.cost_budget)}</td><td className="px-2 py-2 text-end tabular-nums">{INR(p.actual_cost)}</td><td className="px-2 py-2 text-end tabular-nums">{INR(p.remaining_cost_budget)}</td><td className="px-2 py-2 text-end">{p.progress_pct}%</td><td className="px-2 py-2 text-end tabular-nums">{INR(p.estimated_work_value)}</td><td className="px-4 py-2 text-end tabular-nums">{INR(p.client_payments_received)}</td></tr>)}</tbody></table></div>)}
                    </div>
                    <div className="cms-panel flex flex-col gap-1 p-4 text-[13px]"><h2 className="text-sm font-bold text-(--cms-ink)">{tr('estimates:BoqTrackerCom.notMappedToAPhase')}</h2>
                        <p>{tr('estimates:msg.scopes', { count: data.unmapped_scopes.count })} {tr('estimates:BoqTrackerCom.quoted2')} {INR(data.unmapped_scopes.quoted_value)} {tr('estimates:BoqTrackerCom.costBudget2')} {INR(data.unmapped_scopes.cost_budget)}</p>
                        <p>{tr('estimates:BoqTrackerCom.unallocatedExpensesUnallocatedClientPayments', { expenses: INR(data.unallocated.expenses), client_payments: INR(data.unallocated.client_payments) })}</p><p className="text-(--cms-muted)">{data.unallocated.note}</p>
                        <p>{tr('estimates:BoqTrackerCom.pendingRevisions')} {data.pending_revisions}{data.unlinked_approved_revisions ? ` · ${tr('estimates:msg.unlinkedRevisions', { count: data.unlinked_approved_revisions })}` : ''}</p>
                        {Object.values(data.definitions).map((x) => <p key={x} className="text-xs text-(--cms-muted)">{x}</p>)}</div>
                </>
            )}
        </div>
    );
};
export default BoqTrackerCom;
