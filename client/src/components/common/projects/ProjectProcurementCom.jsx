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

const TABS = [{ id: 'quotations', label: 'Quotations' }, { id: 'orders', label: 'Purchase orders' }, { id: 'bids', label: 'Bid packages' }, { id: 'commitments', label: 'Other commitments' }];
const Skeleton = () => <div className="space-y-2 p-4" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="h-9 animate-pulse rounded bg-(--cms-hover)" />)}</div>;

const Table = ({ rows, cols, onRow, empty }) => (rows.length === 0 ? <EmptyPanel title={empty.title}>{empty.text}</EmptyPanel> : (
    <div className="cms-panel overflow-x-auto"><table className="cms-table-cards w-full min-w-[720px] text-left text-sm">
        <thead><tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">{cols.map((c) => <th key={c.h} className={`px-4 py-3 ${c.right ? 'text-right' : ''}`}>{c.h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => (
            <tr key={r.id} className={`border-b border-(--cms-line) last:border-0 ${onRow ? 'cursor-pointer hover:bg-(--cms-hover)' : ''}`} onClick={onRow ? () => onRow(r) : undefined} tabIndex={onRow ? 0 : undefined} onKeyDown={onRow ? (e) => { if (e.key === 'Enter') onRow(r); } : undefined}>
                {cols.map((c) => <td key={c.h} className={`px-4 py-3 ${c.right ? 'text-right tabular-nums' : ''}`}>{c.f(r)}</td>)}
            </tr>))}</tbody>
    </table></div>
));

// Project procurement workspace. Every figure and row comes from /api/procurement/:projectId/*.
const ProjectProcurementCom = () => {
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
                    <button type="button" onClick={() => navigate(rolePath(`/projects/${id}`))} className="mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold text-(--cms-muted) hover:text-(--cms-ink)"><FiArrowLeft size={14} /> Back to project</button>
                    <p className="flex items-center gap-2 text-xs font-semibold text-(--cms-muted)">Procurement<PersonaSuffix /></p>
                    <h1 className="mt-1 text-(--cms-ink)">{project.data?.project?.name ?? 'Project'} · Procurement</h1>
                    <PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" />
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button text="Make quotation" onClick={() => setDialog({ type: 'quote-form' })} />
                    <Button text="Create bid package" variant="secondary" onClick={() => setDialog({ type: 'bid-form' })} />
                    <Button text="BOQ tracker" variant="secondary" onClick={() => navigate(rolePath(`/projects/${id}/boq-tracker`))} />
                </div>
            </div>

            {summary.error ? <ErrorNotice message={summary.error} onRetry={summary.reload} /> : (
                <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-busy={summary.loading}>
                    <StatCard label="Total committed" value={k ? (k.total_committed !== undefined ? INR(k.total_committed) : '—') : '…'} note={k?.subcontract_committed !== undefined ? `Subcontracts ${INR(k.subcontract_committed)} (separate)` : def.total_committed} />
                    <StatCard label="Open purchase orders" value={k ? k.open_purchase_orders : '…'} note="Issued, balance outstanding" />
                    <StatCard label="Pending approvals" value={k ? k.pending_approvals : '…'} note="Quotations and bids" />
                    <StatCard label="Payments due" value={k ? (k.vendor_payments_due !== undefined ? INR(k.vendor_payments_due) : '—') : '…'} note={k?.vendor_payments_made !== undefined ? `Paid so far ${INR(k.vendor_payments_made)}` : undefined} />
                    <StatCard label="Budget variance" value={k ? (k.budget_variance === null || k.budget_variance === undefined ? '—' : INR(k.budget_variance)) : '…'} tone={k?.budget_variance < 0 ? 'text-(--cms-danger)' : ''} note={k?.budget === null ? 'No project budget set' : 'Budget − commitments'} />
                </div>
            )}

            <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto border-b border-(--cms-line)">
                {TABS.map((t) => <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => setParams({ tab: t.id })} className={`shrink-0 border-b-2 px-4 py-2 text-[13px] font-semibold ${tab === t.id ? 'border-primary text-(--cms-ink)' : 'border-transparent text-(--cms-muted) hover:text-(--cms-ink)'}`}>{t.label}</button>)}
            </div>

            {current.error ? <ErrorNotice message={current.error} onRetry={current.reload} /> : current.loading && !current.data ? <div className="cms-panel"><Skeleton /></div> : (
                <>
                    {tab === 'quotations' && <Table rows={quotes.data.quotations} onRow={(r) => setDialog({ type: 'quote', id: r.id })} empty={{ title: 'No quotations yet', text: 'Make a quotation from an active vendor to start the procurement flow.' }} cols={[
                        { h: 'Quotation', f: (r) => r.quote_no }, { h: 'Vendor', f: (r) => <span className="font-semibold text-(--cms-ink)">{r.vendor_name}</span> }, { h: 'Date', f: (r) => r.quote_date }, { h: 'Valid until', f: (r) => r.valid_until ?? '—' },
                        { h: 'Status', f: (r) => <Badge tone={tone(r.status)}>{cap(r.status)}</Badge> }, { h: 'Total', right: true, f: (r) => INR(r.grand_total) }]} />}
                    {tab === 'orders' && <Table rows={orders.data.purchase_orders} onRow={(r) => setDialog({ type: 'po', id: r.id })} empty={{ title: 'No purchase orders yet', text: 'Approve a quotation and convert it to create a purchase order.' }} cols={[
                        { h: 'PO', f: (r) => r.po_no ?? 'Draft' }, { h: 'Vendor', f: (r) => <span className="font-semibold text-(--cms-ink)">{r.vendor_name}</span> }, { h: 'Status', f: (r) => <Badge tone={tone(r.status)}>{cap(r.status)}</Badge> },
                        { h: 'Payment', f: (r) => (r.status === 'issued' ? <Badge tone={tone(r.payment_status)}>{cap(r.payment_status)}</Badge> : '—') }, { h: 'Total', right: true, f: (r) => INR(r.grand_total) }, { h: 'Paid', right: true, f: (r) => INR(r.paid_total) }, { h: 'Outstanding', right: true, f: (r) => INR(r.outstanding) }]} />}
                    {tab === 'bids' && <Table rows={bids.data.bid_packages} onRow={(r) => setDialog({ type: 'bid', id: r.id })} empty={{ title: 'No bid packages yet', text: 'Create a bid package to invite vendors and compare their quotations.' }} cols={[
                        { h: 'Bid', f: (r) => r.bid_no }, { h: 'Title', f: (r) => <span className="font-semibold text-(--cms-ink)">{r.title}</span> }, { h: 'Deadline', f: (r) => r.deadline ?? '—' }, { h: 'Vendors', f: (r) => r.vendor_count }, { h: 'Quotations', f: (r) => r.quotation_count }, { h: 'Status', f: (r) => <Badge tone={tone(r.status)}>{cap(r.status)}</Badge> }]} />}
                    {tab === 'commitments' && <Table rows={legacy.data.commitments} empty={{ title: 'No other commitments', text: 'Manual commitments recorded before purchase orders existed appear here.' }} cols={[
                        { h: 'Vendor', f: (r) => r.vendor_name }, { h: 'Type', f: (r) => r.commitment_type }, { h: 'Status', f: (r) => r.status }, { h: 'Committed', right: true, f: (r) => INR(r.committed_amount) }]} />}
                </>
            )}

            {dialog?.type === 'quote-form' && <QuotationFormDialog projectId={id} quotation={dialog.quotation} items={dialog.items} bids={bids.data?.bid_packages} onClose={() => setDialog(null)} onSaved={() => { notify('Quotation saved'); refreshAll(); }} />}
            {dialog?.type === 'quote' && <QuotationDetailDialog projectId={id} id={dialog.id} onClose={() => setDialog(null)} onChanged={refreshAll} onEdit={(quotation, items) => setDialog({ type: 'quote-form', quotation, items })} onOpenPo={(poId) => { refreshAll(); setDialog({ type: 'po', id: poId }); }} />}
            {dialog?.type === 'po' && <PurchaseOrderDialog projectId={id} id={dialog.id} onClose={() => setDialog(null)} onChanged={refreshAll} />}
            {dialog?.type === 'bid-form' && <BidFormDialog projectId={id} onClose={() => setDialog(null)} onSaved={() => { notify('Bid package created'); refreshAll(); setParams({ tab: 'bids' }); }} />}
            {dialog?.type === 'bid' && <BidDetailDialog projectId={id} id={dialog.id} onClose={() => setDialog(null)} onChanged={refreshAll} onQuote={(qid) => setDialog({ type: 'quote', id: qid })} />}
        </div>
    );
};

export default ProjectProcurementCom;
