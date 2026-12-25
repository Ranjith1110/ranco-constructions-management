import { useCallback, useRef, useState } from 'react';
import { FiArrowLeft } from 'react-icons/fi';
import { Link, useNavigate } from 'react-router-dom';
import Button from '../Button';
import Input from '../Input';
import { businessDate } from '../leads/leadFormat';
import { newRequestKey, useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { procurementApi } from '../procurement/procurementApi';
import { formatINR } from '../projects/projectFormat';
import { messageOf, useResource } from '../projects/projectHooks';
import { Dialog, ErrorNotice, FormError, SelectField } from '../projects/projectUi';
import { financeApi } from '../projects/finance/financeApi';
import ExpenseDialog from '../projects/finance/ExpenseDialog';
import IncomeDialog from '../projects/finance/IncomeDialog';
import { isAmount, PAYMENT_MODES } from '../projects/finance/financeFormat';
import { useRole, useRolePath } from '../roleContext';
import { companyFinanceApi } from './companyFinanceApi';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

// Company-level Add Income / Add Expense. These screens only choose a project; the forms and every server rule are the SAME
// ones used inside the project's Finance tab (client receipts, direct expenses, labour, subcontract, equipment and purchase
// order payments), so a payment recorded here is the one and only record - it is not copied anywhere.

const PoPaymentDialog = ({ projectId, orders, onClose, onSaved, notify }) => {
    useLanguage();
    const [poId, setPoId] = useState('');
    const [type, setType] = useState('partial');
    const [amount, setAmount] = useState('');
    const [date, setDate] = useState(businessDate());
    const [mode, setMode] = useState('Bank Transfer');
    const [reference, setReference] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const key = useRef(newRequestKey());
    const po = orders.find((o) => String(o.id) === poId);
    const full = type === 'full';
    const save = async () => {
        if (busy) return;
        if (!po) return setError(tr('finance:CompanyPostPage.selectAPurchaseOrder'));
        if (!full && (!isAmount(amount) || Number(amount) <= 0)) return setError(tr('finance:CompanyPostPage.enterAnAmountGreaterThan'));
        if (!full && Number(amount) > po.outstanding) return setError(tr('finance:CompanyPostPage.atMostIsOutstandingOn', { outstanding: formatINR(po.outstanding) }));
        setBusy(true); setError('');
        try {
            await procurementApi.pay(projectId, po.id, { payment_type: type, amount: full ? po.outstanding : Number(amount), paid_on: date, payment_mode: mode, reference: reference || undefined }, key.current);
            key.current = newRequestKey();
            notify(tr('finance:CompanyPostPage.purchaseOrderPaymentRecorded'));
            await onSaved();
            onClose();
        } catch (e) { setError(messageOf(e)); setBusy(false); }
    };
    return (
        <Dialog id="po-pay-title" title={tr('finance:CompanyPostPage.payAPurchaseOrder')} onClose={busy ? () => {} : onClose} footer={(<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? tr('common:shared.saving') : tr('common:shared.recordPayment')} variant="danger" onClick={save} disabled={busy} /></>)}>
            <p className="text-xs text-(--cms-muted)">{tr('finance:CompanyPostPage.usesThePurchaseOrderPayment')}</p>
            <div className="flex flex-col gap-3">
                <SelectField label={tr('common:shared.purchaseOrder')} value={poId} onChange={setPoId} placeholder={tr('finance:CompanyPostPage.selectAnIssuedOrderWith')} options={orders.map((o) => ({ value: String(o.id), label: `${o.po_no} · ${o.vendor_name} · due ${formatINR(o.outstanding)}` }))} required />
                <SelectField label={tr('common:shared.paymentType')} value={type} onChange={setType} options={[{ value: 'advance', label: tr('common:shared.advance') }, { value: 'partial', label: tr('finance:CompanyPostPage.partial') }, { value: 'full', label: tr('finance:CompanyPostPage.fullSettleOutstanding') }]} />
                {full ? <Input label={tr('common:shared.amount2')} value={po ? String(po.outstanding) : ''} readOnly disabled helperText={tr('common:more.t6d4486ca')} /> : <Input label={tr('common:shared.amount2')} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label={tr('common:shared.paymentDate')} type="date" value={date} max={businessDate()} onChange={(e) => setDate(e.target.value)} required />
                    <SelectField label={tr('finance:CompanyPostPage.paymentMethod')} value={mode} onChange={setMode} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                </div>
                <Input label={tr('common:shared.reference')} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />
                <FormError message={error} />
            </div>
        </Dialog>
    );
};

/** One loaded project: the existing forms with that project's data. Remounted (key) when the project changes so nothing stale shows. */
const ProjectWorkspace = ({ project, kind, notify, onRecorded, recorded }) => {
    useLanguage();
    const { can } = usePermissions();
    const rolePath = useRolePath();
    const [version, setVersion] = useState(0);
    const [dialog, setDialog] = useState(kind === 'income' ? 'income' : null);
    const id = project.id;
    const overview = useResource((signal) => financeApi.overview(id, {}, signal), [id, version]);
    const list = useResource((signal) => financeApi.invoices(id, {}, signal), [id, version]);
    const opts = useResource((signal) => financeApi.expenseOptions(id, signal), [id, version]);
    const orders = useResource((signal) => procurementApi.orders(id, { status: 'issued' }, signal), [id, version]);
    const refresh = useCallback(async () => { setVersion((n) => n + 1); onRecorded(); }, [onRecorded]);
    const failure = overview.error || list.error || opts.error;
    if (failure && !overview.data) return <ErrorNotice message={failure} onRetry={() => { overview.reload(); list.reload(); opts.reload(); }} />;
    if (!overview.data || !list.data || !opts.data) return <p className="text-[13px] text-(--cms-muted)" role="status">{tr('finance:CompanyPostPage.loadingProject')}</p>;
    const o = overview.data;
    const payable = (orders.data?.purchase_orders ?? []).filter((p) => p.outstanding > 0);
    const caps = o.capabilities;
    const mayRecord = caps.can_pay && can(kind === 'income' ? 'finance.record_income' : 'finance.record_expense');
    const k = o.kpis;
    return (
        <div className="cms-panel flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                    <h2 className="text-sm font-bold text-(--cms-ink)">{project.name}</h2>
                    <p className="text-xs text-(--cms-muted)">{tr('finance:CompanyPostPage.client')} {o.project.client_name ?? project.client_name}</p>
                </div>
                <Link className="text-xs font-semibold text-(--cms-accent-text) hover:underline" to={rolePath(`/projects/${id}/finance`)}>{tr('finance:CompanyPostPage.openProjectFinance')}</Link>
            </div>
            <dl className="grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-4">
                {[['Received', k.revenue], ['Paid out', k.expense], ['Net cash', k.net_cash]].map(([label, value]) => (
                    <div key={label}><dt className="text-(--cms-muted)">{tv(label)}</dt><dd className="font-semibold tabular-nums">{formatINR(value)}</dd></div>
                ))}
            </dl>
            {!mayRecord && <p role="note" className="text-[13px] text-(--cms-muted)">{tr('finance:CompanyPostPage.onlyAnAdministratorOrAccountant')}</p>}
            <div className="flex flex-wrap gap-2">
                {kind === 'income' && <Button text={tr('finance:CompanyPostPage.recordIncome')} variant="success" onClick={() => setDialog('income')} disabled={!mayRecord} />}
                {kind === 'expense' && <Button text={tr('finance:CompanyPostPage.recordExpense')} variant="danger" onClick={() => setDialog('expense')} disabled={!mayRecord} />}
                {kind === 'expense' && <Button text={tr('finance:CompanyPostPage.payAPurchaseOrder')} variant="secondary" onClick={() => setDialog('po')} disabled={!mayRecord || payable.length === 0} />}
            </div>
            {kind === 'expense' && payable.length === 0 && <p className="text-xs text-(--cms-muted)">{tr('finance:CompanyPostPage.noIssuedPurchaseOrderWith')}</p>}
            {recorded > 0 && <p role="status" className="text-[13px] font-semibold text-(--cms-success)">{tr('finance:msg.recorded', { count: recorded })}</p>}
            {dialog === 'income' && <IncomeDialog projectId={id} project={o.project} overview={o} options={opts.data} invoices={list.data.invoices} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
            {dialog === 'expense' && <ExpenseDialog projectId={id} overview={o} options={opts.data} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
            {dialog === 'po' && <PoPaymentDialog projectId={id} orders={payable} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
        </div>
    );
};

const CompanyPostPage = ({ kind }) => {
    useLanguage();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { basePath } = useRole();
    const { toast, notify } = useLeadToast();
    const [projectId, setProjectId] = useState('');
    const [recorded, setRecorded] = useState(0);
    const { data, error, reload } = useResource((signal) => companyFinanceApi.projects(signal), []);
    const income = kind === 'income';
    const project = data?.projects.find((p) => String(p.id) === projectId);
    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-2">
                <button type="button" onClick={() => navigate(rolePath('/finance'), { replace: true })} className="mb-2 flex w-max items-center gap-2 text-xs font-semibold text-(--cms-muted) transition-colors hover:text-(--cms-accent-text)"><FiArrowLeft size={12} className="rtl:-scale-x-100" /> {tr('finance:CompanyPostPage.backToFinance')}</button>
                <h1 className={income ? 'text-(--cms-success)' : 'text-(--cms-danger)'}>{income ? tr('finance:CompanyPostPage.addIncome') : tr('finance:CompanyPostPage.addExpense')}</h1>
                <p className="mt-1 text-[12px] font-medium text-(--cms-muted)">
                    {income ? tr('finance:CompanyPostPage.recordAClientPaymentAgainst') : tr('finance:CompanyPostPage.recordAPaymentMadeOn')}
                </p>
            </div>
            {error && !data ? <ErrorNotice message={error} onRetry={reload} /> : !data ? <p className="text-[13px] text-(--cms-muted)" role="status">{tr('finance:CompanyPostPage.loadingProjects')}</p> : (
                <div className="flex flex-col gap-4">
                    <div className="cms-panel p-4"><SelectField label={tr('common:shared.project')} value={projectId} onChange={(v) => { setProjectId(v); setRecorded(0); }} placeholder={tr('finance:CompanyPostPage.selectAProject')} required options={data.projects.map((p) => ({ value: String(p.id), label: `${p.name} (${p.status})` }))} /></div>
                    {project ? <ProjectWorkspace key={`${kind}-${project.id}`} project={project} kind={kind} notify={notify} onRecorded={() => setRecorded((n) => n + 1)} recorded={recorded} />
                        : <p className="text-[13px] text-(--cms-muted)">{data.projects.length ? tr('finance:CompanyPostPage.chooseAProjectToContinue') : tr('finance:CompanyPostPage.thereAreNoProjectsYet')}</p>}
                    <p className="text-xs text-(--cms-muted)">{tr('finance:CompanyPostPage.lookingForTheCompanyOverview')} <Link className="font-semibold text-(--cms-accent-text) hover:underline" to={`${basePath}/finance`}>{tr('finance:CompanyPostPage.backToFinance')}</Link></p>
                </div>
            )}
        </div>
    );
};

export const FinanceAddIncome = () => {
    useLanguage();
    return <CompanyPostPage kind="income" />;
};
export const FinanceAddExpense = () => {
    useLanguage();
    return <CompanyPostPage kind="expense" />;
};
