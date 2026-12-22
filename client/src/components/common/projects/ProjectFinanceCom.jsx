import { useCallback, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FiArrowLeft } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { PersonaInline } from '../RolePersona';
import { useRolePath } from '../roleContext';
import { useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { formatINR } from './projectFormat';
import { useResource, useSubmit } from './projectHooks';
import { Badge, ConfirmDialog, ErrorNotice, StatCard } from './projectUi';
import { financeApi } from './finance/financeApi';
import ExpenseDialog from './finance/ExpenseDialog';
import IncomeDialog from './finance/IncomeDialog';
import InvoiceFormDialog from './finance/InvoiceFormDialog';
import InvoiceViewDialog from './finance/InvoiceViewDialog';
import InvoicesPanel from './finance/InvoicesPanel';
import { ExpenseCategories, ExpenseLog } from './finance/ExpensePanels';
import LedgerPanel from './finance/LedgerPanel';
import { usePermissions } from '../permissions/permissionContext';

const Line = ({ label, value, strong }) => <div className={`flex items-baseline justify-between gap-3 py-1 text-[13px] ${strong ? 'font-bold text-(--cms-ink)' : 'text-(--cms-ink-2)'}`}><dt>{label}</dt><dd className="tabular-nums">{value}</dd></div>;

const CancelDialog = ({ invoice, onClose, onDone, notify }) => {
    const [reason, setReason] = useState('');
    const { busy, error, run } = useSubmit(onClose);
    const draft = invoice.status === 'draft';
    return (
        <ConfirmDialog id="cancel-invoice-title" title={draft ? 'Discard draft' : 'Cancel invoice'} confirmText={draft ? 'Discard draft' : 'Cancel invoice'} busy={busy} error={error} onCancel={onClose}
            onConfirm={() => run(async () => { await financeApi.cancelInvoice(invoice.id, { reason }); notify(draft ? 'Draft discarded' : 'Invoice cancelled'); await onDone(); })}>
            <p>{draft ? 'This draft will be discarded.' : `Invoice ${invoice.invoice_no} will be cancelled. Its number is kept and never reused. An invoice with payments cannot be cancelled.`}</p>
            <Input label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </ConfirmDialog>
    );
};

/** Project Finance: actual receipts, payments, invoices and the project ledger. All figures come from the central ledger. */
const ProjectFinanceCom = () => {
    const { can } = usePermissions();
    const { id } = useParams();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { toast, notify } = useLeadToast();
    const [version, setVersion] = useState(0);
    const [dialog, setDialog] = useState(null);

    const overview = useResource((signal) => financeApi.overview(id, {}, signal), [id, version]);
    const list = useResource((signal) => financeApi.invoices(id, {}, signal), [id, version]);
    const opts = useResource((signal) => financeApi.expenseOptions(id, signal), [id, version]);
    const adv = useResource((signal) => financeApi.unallocated(id, signal), [id, version]);
    const refresh = useCallback(async () => { setVersion((n) => n + 1); }, []);
    const close = () => setDialog(null);

    if (overview.error && !overview.data) return <div className="p-4"><ErrorNotice message={overview.error} onRetry={overview.reload} /></div>;
    if (!overview.data || !list.data || !opts.data) return <p className="p-6 text-[13px] text-(--cms-muted)" role="status">Loading finance…</p>;
    const o = overview.data;
    const mayPay = o.capabilities.can_pay;
    const canPay = mayPay && can('finance.invoice');
    const canIncome = mayPay && can('finance.record_income');
    const canExpense = mayPay && can('finance.record_expense');
    const k = o.kpis;
    const c = o.contract;
    const invoices = list.data.invoices;
    const receipts = adv.data?.receipts ?? [];

    return (
        <div className="flex flex-col gap-4 p-4 sm:p-6">
            <LeadToast toast={toast} />
            <header className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                    <button type="button" onClick={() => navigate(rolePath(`/projects/${id}`))} className="mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold text-(--cms-muted) hover:text-(--cms-ink)"><FiArrowLeft size={14} /> Back to project</button>
                    <h1 className="truncate text-xl font-bold text-(--cms-ink)">{o.project.name} · Finance</h1>
                    <p className="flex flex-wrap items-center gap-2 text-[12.5px] text-(--cms-muted)">Client: {o.project.client_name ?? '—'} <Badge tone="neutral">{o.project.status}</Badge><PersonaInline scope="project" /></p>
                </div>
                <div className="flex flex-wrap gap-2">{canIncome && <Button text="Add income" variant="primary" icon="FiPlus" onClick={() => setDialog({ kind: 'income' })} />}{canExpense && <Button text="Add expense" variant="secondary" icon="FiPlus" onClick={() => setDialog({ kind: 'expense' })} />}</div>
            </header>

            <section aria-label="Key figures" className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 xl:grid-cols-4">
                <StatCard label="Revenue from client" value={formatINR(k.revenue)} note="Actual receipts" tone="text-(--cms-success)" />
                <StatCard label="Expense" value={formatINR(k.expense)} note="Actual payments" tone="text-(--cms-danger)" />
                <StatCard label="Net cash" value={`${k.net_cash < 0 ? '-' : ''}${formatINR(Math.abs(k.net_cash))}`} note="Receipts − payments (not profit)" tone={k.net_cash < 0 ? 'text-(--cms-danger)' : ''} />
                <StatCard label="Outstanding" value={formatINR(k.invoice_outstanding)} note="Issued invoices only" tone="text-(--cms-warning)" />
            </section>

            <section aria-label="Contract summary" className="cms-panel p-4">
                <h2 className="mb-1 text-sm font-semibold text-(--cms-ink)">Contract summary</h2>
                <dl className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
                    <Line label="Original contract" value={formatINR(c.original_contract)} />
                    <Line label={`Approved variations (${c.approved_count})`} value={formatINR(c.approved_variations)} />
                    <Line label="Revised contract" value={formatINR(c.revised_contract)} strong />
                    <Line label="Pending review (not counted)" value={formatINR(c.pending_review_amount)} />
                    <Line label="Received to date" value={formatINR(c.client_receipts_to_date)} />
                    <Line label="Remaining contract" value={formatINR(c.remaining_contract_amount)} strong />
                    {o.unallocated_advances > 0 && <Line label="Unallocated advances" value={formatINR(o.unallocated_advances)} />}
                    {o.budget.project_budget > 0 && <Line label="Remaining spending budget" value={formatINR(o.budget.remaining_spending_budget)} />}
                </dl>
                {o.budget.over_budget && <p role="alert" className="mt-2 text-xs font-semibold text-(--cms-danger)">Spending is over the project budget.</p>}
                {!o.company.ready_for_invoices && canPay && <p role="alert" className="mt-2 text-xs font-medium text-(--cms-warning)">Company legal details are not set. Invoices can be saved as drafts, but cannot be issued until the company profile is completed in Settings.</p>}
            </section>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,13fr)_minmax(0,7fr)]">
                <InvoicesPanel invoices={invoices} summary={o.invoices} canPay={canPay} notify={notify}
                    onView={(i) => setDialog({ kind: 'view', id: i.id })} onPay={(i) => setDialog({ kind: 'income', preset: { invoiceId: i.id } })}
                    onNew={() => setDialog({ kind: 'invoice' })} onEmail={(i) => setDialog({ kind: 'view', id: i.id })} />
                <div className="flex min-w-0 flex-col gap-4">
                    <ExpenseLog projectId={id} version={version} canReverse={o.capabilities.can_approve} onChanged={refresh} notify={notify} />
                    <ExpenseCategories canManage={mayPay && can('finance.manage_categories')} version={version} onChanged={refresh} notify={notify} />
                </div>
            </div>

            <LedgerPanel projectId={id} version={version} onOpenSource={() => navigate(rolePath(`/projects/${id}`))} />

            {dialog?.kind === 'income' && <IncomeDialog projectId={id} project={o.project} overview={o} options={opts.data} invoices={invoices} preset={dialog.preset} onClose={close} onSaved={refresh} notify={notify} />}
            {dialog?.kind === 'expense' && <ExpenseDialog projectId={id} overview={o} options={opts.data} onClose={close} onSaved={refresh} notify={notify} />}
            {dialog?.kind === 'invoice' && <InvoiceFormDialog projectId={id} overview={o} options={opts.data} editing={dialog.editing} onClose={close} onSaved={refresh} notify={notify} />}
            {dialog?.kind === 'view' && <InvoiceViewDialog invoiceId={dialog.id} canPay={canPay} unallocated={receipts} onClose={close} onChanged={refresh} notify={notify}
                onPay={(i) => setDialog({ kind: 'income', preset: { invoiceId: i.id } })} onEdit={(i) => setDialog({ kind: 'invoice', editing: i })} onCancel={(i) => setDialog({ kind: 'cancel', invoice: i })} />}
            {dialog?.kind === 'cancel' && <CancelDialog invoice={dialog.invoice} onClose={close} onDone={refresh} notify={notify} />}
        </div>
    );
};

export default ProjectFinanceCom;
