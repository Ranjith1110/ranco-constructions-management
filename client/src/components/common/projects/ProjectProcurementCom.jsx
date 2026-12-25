import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { FiArrowLeft } from 'react-icons/fi';
import Button from '../Button';
import { PersonaLine, PersonaSuffix } from '../RolePersona';
import { useRolePath } from '../roleContext';
import { useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { Badge, EmptyPanel, ErrorNotice, StatCard } from './projectUi';
import { useResource } from './projectHooks';
import { projectApi } from './projectApi';
import { procurementApi } from '../procurement/procurementApi';
import { INR, cap, tone } from '../procurement/procurementFormat';
import { QuotationDetailDialog, QuotationFormDialog } from '../procurement/QuotationDialogs';
import PurchaseOrderDialog from '../procurement/PurchaseOrderDialog';
import { BidDetailDialog, BidFormDialog } from '../procurement/BidDialogs';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const TABS = [{ id: 'quotations', get label() { return tr('projects:ProjectProcurementCom.quotations'); } }, { id: 'orders', get label() { return tr('projects:ProjectProcurementCom.purchaseOrders'); } }, { id: 'bids', get label() { return tr('projects:ProjectProcurementCom.bidPackages'); } }, { id: 'commitments', get label() { return tr('projects:ProjectProcurementCom.otherCommitments'); } }];
const Skeleton = () => {
    useLanguage();
    return <div className="space-y-2 p-4" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="h-9 animate-pulse rounded bg-(--cms-hover)" />)}</div>;
};

const Table = ({ rows, cols, onRow, empty }) => {
    useLanguage();
    return (rows.length === 0 ? <EmptyPanel title={empty.title}>{empty.text}</EmptyPanel> : (
    <div className="cms-panel overflow-x-auto"><table className="cms-table-cards w-full min-w-[720px] text-start text-sm">
        <thead><tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">{cols.map((c) => <th key={c.h} className={`px-4 py-3 ${c.right ? 'text-end' : ''}`}>{c.h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => (
            <tr key={r.id} className={`border-b border-(--cms-line) last:border-0 ${onRow ? 'cursor-pointer hover:bg-(--cms-hover)' : ''}`} onClick={onRow ? () => onRow(r) : undefined} tabIndex={onRow ? 0 : undefined} onKeyDown={onRow ? (e) => { if (e.key === 'Enter') onRow(r); } : undefined}>
                {cols.map((c) => <td key={c.h} className={`px-4 py-3 ${c.right ? 'text-end tabular-nums' : ''}`}>{c.f(r)}</td>)}
            </tr>))}</tbody>
    </table></div>
));
};

// Project procurement workspace. Every figure and row comes from /api/procurement/:projectId/*.
const ProjectProcurementCom = () => {
    useLanguage();
    const { id } = useParams();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const [params, setParams] = useSearchParams();
    const tab = TABS.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'quotations';
    const { toast, notify } = useLeadToast();
    const [dialog, setDialog] = useState(null);

    const project = useResource((signal) => projectApi.get(id, signal), [id]);
    const summary = useResource((signal) => procurementApi.summary(id, signal), [id]);
    const quotes = useResource((signal) => procurementApi.quotations(id, {}, signal), [id]);
    const orders = useResource((signal) => procurementApi.orders(id, {}, signal), [id]);
    const bids = useResource((signal) => procurementApi.bids(id, signal), [id]);
    const legacy = useResource((signal) => procurementApi.commitments(id, signal), [id]);
    const refreshAll = () => { summary.reload(); quotes.reload(); orders.reload(); bids.reload(); };
    const k = summary.data?.kpis;
    const def = summary.data?.definitions ?? {};
    const current = { quotations: quotes, orders, bids, commitments: legacy }[tab];

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <button type="button" onClick={() => navigate(rolePath(`/projects/${id}`))} className="mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold text-(--cms-muted) hover:text-(--cms-ink)"><FiArrowLeft size={14} className="rtl:-scale-x-100" /> {tr('common:shared.backToProject')}</button>
                    <p className="flex items-center gap-2 text-xs font-semibold text-(--cms-muted)">{tr('common:shared.procurement')}<PersonaSuffix /></p>
                    <h1 className="mt-1 text-(--cms-ink)">{project.data?.project?.name ?? tr('common:shared.project')} · {tr('common:screens.procurement')}</h1>
                    <PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" />
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button text={tr('projects:ProjectProcurementCom.makeQuotation')} onClick={() => setDialog({ type: 'quote-form' })} />
                    <Button text={tr('projects:ProjectProcurementCom.createBidPackage')} variant="secondary" onClick={() => setDialog({ type: 'bid-form' })} />
                    <Button text={tr('projects:ProjectProcurementCom.boqTracker')} variant="secondary" onClick={() => navigate(rolePath(`/projects/${id}/boq-tracker`))} />
                </div>
            </div>

            {summary.error ? <ErrorNotice message={summary.error} onRetry={summary.reload} /> : (
                <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-busy={summary.loading}>
                    <StatCard label={tr('projects:ProjectProcurementCom.totalCommitted')} value={k ? (k.total_committed !== undefined ? INR(k.total_committed) : '—') : '…'} note={k?.subcontract_committed !== undefined ? tr('projects:ProjectProcurementCom.subcontractsSeparate', { subcontract_committed: INR(k.subcontract_committed) }) : def.total_committed} />
                    <StatCard label={tr('projects:ProjectProcurementCom.openPurchaseOrders')} value={k ? k.open_purchase_orders : '…'} note={tr('projects:ProjectProcurementCom.issuedBalanceOutstanding')} />
                    <StatCard label={tr('projects:ProjectProcurementCom.pendingApprovals')} value={k ? k.pending_approvals : '…'} note={tr('projects:ProjectProcurementCom.quotationsAndBids')} />
                    <StatCard label={tr('projects:ProjectProcurementCom.paymentsDue')} value={k ? (k.vendor_payments_due !== undefined ? INR(k.vendor_payments_due) : '—') : '…'} note={k?.vendor_payments_made !== undefined ? tr('projects:ProjectProcurementCom.paidSoFar', { vendor_payments_made: INR(k.vendor_payments_made) }) : undefined} />
                    <StatCard label={tr('projects:ProjectProcurementCom.budgetVariance')} value={k ? (k.budget_variance === null || k.budget_variance === undefined ? '—' : INR(k.budget_variance)) : '…'} tone={k?.budget_variance < 0 ? 'text-(--cms-danger)' : ''} note={k?.budget === null ? tr('projects:ProjectProcurementCom.noProjectBudgetSet') : tr('projects:ProjectProcurementCom.budgetCommitments')} />
                </div>
            )}

            <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto border-b border-(--cms-line)">
                {TABS.map((t) => <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => setParams({ tab: t.id })} className={`shrink-0 border-b-2 px-4 py-2 text-[13px] font-semibold ${tab === t.id ? 'border-primary text-(--cms-ink)' : 'border-transparent text-(--cms-muted) hover:text-(--cms-ink)'}`}>{tv(t.label)}</button>)}
            </div>

            {current.error ? <ErrorNotice message={current.error} onRetry={current.reload} /> : current.loading && !current.data ? <div className="cms-panel"><Skeleton /></div> : (
                <>
                    {tab === 'quotations' && <Table rows={quotes.data.quotations} onRow={(r) => setDialog({ type: 'quote', id: r.id })} empty={{ title: tr('projects:ProjectProcurementCom.noQuotationsYet'), text: tr('projects:ProjectProcurementCom.makeAQuotationFromAn') }} cols={[
                        { h: tr('common:more.t5a232fc6'), f: (r) => r.quote_no }, { h: tr('common:more.td96159ff'), f: (r) => <span className="font-semibold text-(--cms-ink)">{r.vendor_name}</span> }, { h: tr('common:more.teb9a4bc1'), f: (r) => r.quote_date }, { h: tr('common:more.tc8214d35'), f: (r) => r.valid_until ?? '—' },
                        { h: tr('common:more.tbae7d5be'), f: (r) => <Badge tone={tone(r.status)}>{tv(cap(r.status))}</Badge> }, { h: tr('common:more.tb25928c6'), right: true, f: (r) => INR(r.grand_total) }]} />}
                    {tab === 'orders' && <Table rows={orders.data.purchase_orders} onRow={(r) => setDialog({ type: 'po', id: r.id })} empty={{ title: tr('projects:ProjectProcurementCom.noPurchaseOrdersYet'), text: tr('projects:ProjectProcurementCom.approveAQuotationAndConvert') }} cols={[
                        { h: tr('common:more.teea0c00c'), f: (r) => r.po_no ?? tr('common:more.t23d33e22') }, { h: tr('common:more.td96159ff'), f: (r) => <span className="font-semibold text-(--cms-ink)">{r.vendor_name}</span> }, { h: tr('common:more.tbae7d5be'), f: (r) => <Badge tone={tone(r.status)}>{tv(cap(r.status))}</Badge> },
                        { h: tr('common:more.tb41a92be'), f: (r) => (r.status === 'issued' ? <Badge tone={tone(r.payment_status)}>{cap(r.payment_status)}</Badge> : '—') }, { h: tr('common:more.tb25928c6'), right: true, f: (r) => INR(r.grand_total) }, { h: tr('common:more.tdc9d4584'), right: true, f: (r) => INR(r.paid_total) }, { h: tr('common:more.tf8ee57ec'), right: true, f: (r) => INR(r.outstanding) }]} />}
                    {tab === 'bids' && <Table rows={bids.data.bid_packages} onRow={(r) => setDialog({ type: 'bid', id: r.id })} empty={{ title: tr('projects:ProjectProcurementCom.noBidPackagesYet'), text: tr('projects:ProjectProcurementCom.createABidPackageTo') }} cols={[
                        { h: tr('common:more.tce75bff8'), f: (r) => r.bid_no }, { h: tr('common:more.t768e0c1c'), f: (r) => <span className="font-semibold text-(--cms-ink)">{r.title}</span> }, { h: tr('common:more.t2b12f369'), f: (r) => r.deadline ?? '—' }, { h: tr('common:more.t634d8941'), f: (r) => r.vendor_count }, { h: tr('common:more.t7801f2bc'), f: (r) => r.quotation_count }, { h: tr('common:more.tbae7d5be'), f: (r) => <Badge tone={tone(r.status)}>{tv(cap(r.status))}</Badge> }]} />}
                    {tab === 'commitments' && <Table rows={legacy.data.commitments} empty={{ title: tr('projects:ProjectProcurementCom.noOtherCommitments'), text: tr('projects:ProjectProcurementCom.manualCommitmentsRecordedBeforePurchase') }} cols={[
                        { h: tr('common:more.td96159ff'), f: (r) => r.vendor_name }, { h: tr('common:more.t3deb7456'), f: (r) => r.commitment_type }, { h: tr('common:more.tbae7d5be'), f: (r) => r.status }, { h: tr('common:more.t82606b0c'), right: true, f: (r) => INR(r.committed_amount) }]} />}
                </>
            )}

            {dialog?.type === 'quote-form' && <QuotationFormDialog projectId={id} quotation={dialog.quotation} items={dialog.items} bids={bids.data?.bid_packages} onClose={() => setDialog(null)} onSaved={() => { notify(tr('projects:ProjectProcurementCom.quotationSaved')); refreshAll(); }} />}
            {dialog?.type === 'quote' && <QuotationDetailDialog projectId={id} id={dialog.id} onClose={() => setDialog(null)} onChanged={refreshAll} onEdit={(quotation, items) => setDialog({ type: 'quote-form', quotation, items })} onOpenPo={(poId) => { refreshAll(); setDialog({ type: 'po', id: poId }); }} />}
            {dialog?.type === 'po' && <PurchaseOrderDialog projectId={id} id={dialog.id} onClose={() => setDialog(null)} onChanged={refreshAll} />}
            {dialog?.type === 'bid-form' && <BidFormDialog projectId={id} onClose={() => setDialog(null)} onSaved={() => { notify(tr('projects:ProjectProcurementCom.bidPackageCreated')); refreshAll(); setParams({ tab: 'bids' }); }} />}
            {dialog?.type === 'bid' && <BidDetailDialog projectId={id} id={dialog.id} onClose={() => setDialog(null)} onChanged={refreshAll} onQuote={(qid) => setDialog({ type: 'quote', id: qid })} />}
        </div>
    );
};

export default ProjectProcurementCom;
