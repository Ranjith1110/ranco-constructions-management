import { useState } from 'react';
import { FiArrowLeft } from 'react-icons/fi';
import { useNavigate } from 'react-router-dom';
import Button from '../Button';
import { businessDate } from '../leads/leadFormat';
import { newRequestKey, useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { formatDate } from '../projects/projectFormat';
import { messageOf, useResource } from '../projects/projectHooks';
import { Badge, ConfirmDialog, EmptyPanel, ErrorNotice } from '../projects/projectUi';
import { useRolePath } from '../roleContext';
import { companyFinanceApi } from './companyFinanceApi';
import { pill, td } from './financeConstants';
import { Money, Th } from './financeShared';
import { AdvanceDialog, LineDialog, PayDialog, SalaryDialog } from './PayrollDialogs';

const TABS = ['RUNS', 'STAFF SALARIES', 'ADVANCES', 'READINESS'];
const TONE = { draft: 'neutral', calculated: 'info', reviewed: 'info', processed: 'warning', partially_paid: 'warning', paid: 'success', cancelled: 'danger' };
const STATE_TONE = { available: 'success', partial: 'warning', missing: 'danger' };
const label = (s) => s.replace('_', ' ');

const RunDetail = ({ id, staff, notify, onChanged }) => {
    const [version, setVersion] = useState(0);
    const [dialog, setDialog] = useState(null);
    const [confirm, setConfirm] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const { data, error: loadError, reload } = useResource((signal) => companyFinanceApi.run(id, signal), [id, version]);
    const done = async () => { setDialog(null); setConfirm(null); setBusy(false); setVersion((n) => n + 1); await onChanged(); };
    if (loadError && !data) return <ErrorNotice message={loadError} onRetry={reload} />;
    if (!data) return <p className="text-[13px] text-(--cms-muted)" role="status">Loading run…</p>;
    const { run, lines, payments } = data;
    const act = async (action, body, text) => {
        setBusy(true); setError('');
        try { await companyFinanceApi.runAction(id, action, body); notify(text); await done(); } catch (e) { setError(messageOf(e)); setBusy(false); setConfirm(null); }
    };
    const editable = ['calculated', 'reviewed'].includes(run.status);
    const payable = ['processed', 'partially_paid'].includes(run.status);
    const balance = (userId) => staff.find((s) => s.id === userId)?.advance_balance ?? 0;
    return (
        <div className="cms-panel flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-(--cms-ink)">Run {run.month} <Badge tone={TONE[run.status]}>{label(run.status)}</Badge></h3>
                <div className="flex flex-wrap gap-2">
                    {['draft', 'calculated', 'reviewed'].includes(run.status) && <Button text={run.status === 'draft' ? 'Calculate' : 'Recalculate'} variant="secondary" disabled={busy} onClick={() => act('calculate', {}, 'Run calculated')} />}
                    {run.status === 'calculated' && <Button text="Mark reviewed" variant="secondary" disabled={busy} onClick={() => act('review', {}, 'Run marked reviewed')} />}
                    {run.status === 'reviewed' && <Button text="Process run" variant="primary" disabled={busy} onClick={() => setConfirm('process')} />}
                    {['draft', 'calculated', 'reviewed', 'processed'].includes(run.status) && <Button text="Cancel run" variant="danger" disabled={busy} onClick={() => setConfirm('cancel')} />}
                </div>
            </div>
            <FormErrorLine message={error} />
            <dl className="grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-5">
                {[['Staff', run.staff_count, true], ['Base salary', run.total_base_salary], ['Deductions', run.total_deductions], ['Net salary', run.total_net_salary], ['Paid', run.paid], ['Outstanding', run.outstanding]].map(([k, v, plain]) => (
                    <div key={k}><dt className="text-(--cms-muted)">{k}</dt><dd className="font-semibold">{plain ? v : <Money value={v} />}</dd></div>
                ))}
            </dl>
            {run.status === 'processed' && <p className="text-xs text-(--cms-muted)">Processed does not mean paid. No cash has moved until a salary payment is recorded.</p>}
            {lines.length === 0 ? <EmptyPanel title="No salary lines yet">Calculate the run to pull in staff who have a salary on record.</EmptyPanel> : (
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] border-collapse">
                        <thead><tr className="border-b border-(--cms-line)"><Th>Staff</Th><Th right>Base</Th><Th right>Deduction</Th><Th right>Advance recovery</Th><Th right>Net</Th><Th right>Paid</Th><Th right>Unpaid</Th><Th>Action</Th></tr></thead>
                        <tbody>{lines.map((l) => (
                            <tr key={l.id} className="border-b border-(--cms-line)">
                                <td className={td}>{l.name}{l.snapshot?.joined_during_month && <span className="block text-xs text-(--cms-warning)">Joined this month — review the amount</span>}{l.deduction_reason && <span className="block text-xs text-(--cms-muted)">{l.deduction_reason}</span>}</td>
                                <td className={`${td} text-end`}><Money value={l.base_salary} /></td><td className={`${td} text-end`}><Money value={l.manual_deduction} /></td><td className={`${td} text-end`}><Money value={l.advance_recovery} /></td>
                                <td className={`${td} text-end font-semibold`}><Money value={l.net_salary} /></td><td className={`${td} text-end`}><Money value={l.paid_amount} /></td><td className={`${td} text-end`}><Money value={l.outstanding} /></td>
                                <td className={td}>
                                    {editable && <button type="button" className={pill} onClick={() => setDialog({ kind: 'line', line: l })}>Adjust</button>}
                                    {payable && l.outstanding > 0 && <button type="button" className={pill} onClick={() => setDialog({ kind: 'pay', line: l })}>Pay</button>}
                                </td>
                            </tr>
                        ))}</tbody>
                    </table>
                </div>
            )}
            {payments.length > 0 && (
                <div>
                    <h4 className="mb-1 text-xs font-semibold text-(--cms-muted)">Salary payments</h4>
                    <ul className="text-[13px] text-(--cms-ink-2)">{payments.map((p) => <li key={p.id} className="flex flex-wrap justify-between gap-2 border-b border-(--cms-line) py-1"><span>{p.name} · {formatDate(p.paid_on)} · {p.payment_mode} · {p.voucher_no}</span><Money value={p.amount} /></li>)}</ul>
                </div>
            )}
            {dialog?.kind === 'line' && <LineDialog line={dialog.line} balance={balance(dialog.line.user_id)} onClose={() => setDialog(null)} onDone={done} />}
            {dialog?.kind === 'pay' && <PayDialog line={dialog.line} onClose={() => setDialog(null)} onDone={done} notify={notify} />}
            {confirm === 'process' && <ConfirmDialog id="process-title" title="Process this payroll run?" confirmText="Process run" busy={busy} onConfirm={() => act('process', {}, 'Run processed')} onCancel={() => setConfirm(null)}>The salary lines are frozen and any advance recoveries are applied. No money is paid by processing.</ConfirmDialog>}
            {confirm === 'cancel' && <ConfirmDialog id="cancel-run-title" title="Cancel this payroll run?" confirmText="Cancel run" busy={busy} onConfirm={() => act('cancel', { reason: 'Cancelled by administrator' }, 'Run cancelled')} onCancel={() => setConfirm(null)}>A run with salary payments cannot be cancelled. This cannot be undone.</ConfirmDialog>}
        </div>
    );
};

const FormErrorLine = ({ message }) => (message ? <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{message}</p> : null);

const FinancePayrollCom = () => {
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { toast, notify } = useLeadToast();
    const [tab, setTab] = useState('RUNS');
    const [month, setMonth] = useState(businessDate().slice(0, 7));
    const [selected, setSelected] = useState(null);
    const [version, setVersion] = useState(0);
    const [dialog, setDialog] = useState(null);
    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState('');
    const runs = useResource((signal) => companyFinanceApi.runs({}, signal), [version]);
    const staff = useResource((signal) => companyFinanceApi.staff(signal), [version]);
    const advances = useResource((signal) => companyFinanceApi.advances({}, signal), [version]);
    const pre = useResource((signal) => companyFinanceApi.prerequisites(signal), []);
    const refresh = async () => { setVersion((n) => n + 1); };
    const closeDialog = async () => { setDialog(null); await refresh(); };

    const create = async () => {
        setCreating(true); setCreateError('');
        try {
            const res = await companyFinanceApi.createRun({ pay_month: month }, newRequestKey());
            setSelected(res.run.id); await refresh(); notify(res.created ? 'Payroll run created' : 'Run already exists');
        } catch (e) { setCreateError(messageOf(e)); }
        setCreating(false);
    };

    const header = (
        <div className="cms-feature-header flex flex-col gap-2">
            <button type="button" onClick={() => navigate(rolePath('/finance'), { replace: true })} className="mb-2 flex w-max items-center gap-2 text-xs font-semibold text-(--cms-muted) transition-colors hover:text-(--cms-accent-text)"><FiArrowLeft size={12} /> Back to finance</button>
            <h1 className="text-(--cms-ink)">Payroll</h1>
            <p className="mt-1 text-[12px] font-medium text-(--cms-muted)">Company staff salaries. Separate from construction-labour wages, which come from Field Operations attendance.</p>
        </div>
    );
    const blocked = runs.error && !runs.data;
    if (blocked) return <div className="cms-page flex w-full flex-col">{header}<ErrorNotice message={runs.error} onRetry={runs.reload} /></div>;
    if (!runs.data || !staff.data) return <div className="cms-page flex w-full flex-col">{header}<p className="text-[13px] text-(--cms-muted)" role="status">Loading payroll…</p></div>;
    const readiness = pre.data;

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            {header}
            {readiness && (
                <div className="rounded-md border border-(--cms-warning-line) bg-(--cms-warning-bg) p-3 text-xs text-(--cms-ink-2)" role="note">
                    <p className="font-semibold">Attendance-based deductions are not available.</p>
                    <p className="mt-1">{readiness.blocking}</p>
                </div>
            )}
            <div className="custom-scrollbar flex overflow-x-auto border-b border-(--cms-line)" role="tablist" aria-label="Payroll sections">
                {TABS.map((t) => (
                    <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`cms-tab shrink-0 border-b-2 px-5 py-3.5 text-xs font-semibold transition-colors ${tab === t ? 'border-primary text-(--cms-accent-text)' : 'border-transparent text-(--cms-muted) hover:text-(--cms-ink)'}`}>{t.charAt(0) + t.slice(1).toLowerCase()}</button>
                ))}
            </div>

            {tab === 'RUNS' && (
                <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-end gap-3">
                        <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">Payroll month<input type="month" aria-label="Payroll month" value={month} max={businessDate().slice(0, 7)} onChange={(e) => setMonth(e.target.value)} className="cms-field-control h-9 text-[13px]" /></label>
                        <Button text={creating ? 'Creating…' : 'New payroll run'} variant="primary" onClick={create} disabled={creating || !month} />
                    </div>
                    <FormErrorLine message={createError} />
                    {runs.data.runs.length === 0 ? <EmptyPanel title="No payroll runs">Choose a month and create a run. Nothing is generated automatically.</EmptyPanel> : (
                        <div className="cms-panel overflow-x-auto">
                            <table className="w-full min-w-[720px] border-collapse">
                                <thead><tr className="border-b border-(--cms-line)"><Th>Month</Th><Th>Status</Th><Th right>Staff</Th><Th right>Base salary</Th><Th right>Deductions</Th><Th right>Net salary</Th><Th right>Paid</Th><Th right>Outstanding</Th></tr></thead>
                                <tbody>{runs.data.runs.map((r) => (
                                    <tr key={r.id} className={`cursor-pointer border-b border-(--cms-line) hover:bg-(--cms-hover) ${selected === r.id ? 'bg-(--cms-selection)' : ''}`} onClick={() => setSelected(r.id)}>
                                        <td className={td}><button type="button" className="font-semibold text-(--cms-accent-text) hover:underline" onClick={() => setSelected(r.id)} aria-label={`Open payroll run ${r.month}`}>{r.month}</button></td>
                                        <td className={td}><Badge tone={TONE[r.status]}>{label(r.status)}</Badge></td><td className={`${td} text-end`}>{r.staff_count}</td>
                                        <td className={`${td} text-end`}><Money value={r.total_base_salary} /></td><td className={`${td} text-end`}><Money value={r.total_deductions} /></td><td className={`${td} text-end`}><Money value={r.total_net_salary} /></td><td className={`${td} text-end`}><Money value={r.paid} /></td><td className={`${td} text-end`}><Money value={r.outstanding} /></td>
                                    </tr>
                                ))}</tbody>
                            </table>
                        </div>
                    )}
                    {selected && <RunDetail key={selected} id={selected} staff={staff.data.staff} notify={notify} onChanged={refresh} />}
                </div>
            )}

            {tab === 'STAFF SALARIES' && (
                <div className="cms-panel overflow-x-auto">
                    <table className="w-full min-w-[640px] border-collapse">
                        <thead><tr className="border-b border-(--cms-line)"><Th>Staff</Th><Th>Role</Th><Th>Joined</Th><Th>Status</Th><Th right>Monthly salary</Th><Th>Effective from</Th><Th>Action</Th></tr></thead>
                        <tbody>{staff.data.staff.map((s) => (
                            <tr key={s.id} className="border-b border-(--cms-line)"><td className={td}>{s.name}</td><td className={td}>{s.role.replace('_', ' ')}</td><td className={td}>{s.joining_date ? formatDate(s.joining_date) : 'Not recorded'}</td><td className={td}><Badge tone={s.status === 'active' ? 'success' : 'neutral'}>{s.status}</Badge></td>
                                <td className={`${td} text-end`}>{s.monthly_salary ? <Money value={s.monthly_salary} /> : <span className="text-(--cms-muted)">Not set</span>}</td><td className={td}>{s.effective_from ? formatDate(s.effective_from) : '—'}</td>
                                <td className={td}><button type="button" className={pill} onClick={() => setDialog({ kind: 'salary', person: s })}>{s.monthly_salary ? 'Change' : 'Set salary'}</button></td></tr>
                        ))}</tbody>
                    </table>
                </div>
            )}

            {tab === 'ADVANCES' && advances.data && (
                <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-center justify-between gap-2"><p className="max-w-2xl text-xs text-(--cms-muted)">{advances.data.note}</p><Button text="Record advance" variant="danger" onClick={() => setDialog({ kind: 'advance' })} /></div>
                    {advances.data.balances.length > 0 && (
                        <div className="cms-panel p-4"><h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">Outstanding advance balances</h3>{advances.data.balances.map((b) => <div key={b.user_id} className="flex justify-between py-1 text-[13px]"><span>{b.name}</span><Money value={b.outstanding} /></div>)}</div>
                    )}
                    {advances.data.advances.length === 0 ? <EmptyPanel title="No staff advances">Recorded advances appear here and in the company ledger.</EmptyPanel> : (
                        <div className="cms-panel overflow-x-auto">
                            <table className="w-full min-w-[640px] border-collapse">
                                <thead><tr className="border-b border-(--cms-line)"><Th>Date</Th><Th>Staff</Th><Th>Voucher</Th><Th>Method</Th><Th right>Amount</Th><Th>Recorded by</Th></tr></thead>
                                <tbody>{advances.data.advances.map((a) => <tr key={a.id} className="border-b border-(--cms-line)"><td className={td}>{formatDate(a.advance_date)}</td><td className={td}>{a.name}</td><td className={td}>{a.voucher_no}</td><td className={td}>{a.payment_mode}</td><td className={`${td} text-end`}><Money value={a.amount} /></td><td className={td}>{a.recorded_by_name ?? '—'}</td></tr>)}</tbody>
                            </table>
                        </div>
                    )}
                </div>
            )}

            {tab === 'READINESS' && readiness && (
                <div className="cms-panel p-4">
                    <h2 className="mb-2 text-sm font-bold text-(--cms-ink)">Payroll prerequisites</h2>
                    <ul className="divide-y divide-(--cms-line)">{readiness.items.map((i) => <li key={i.key} className="flex flex-wrap items-start justify-between gap-2 py-2 text-[13px]"><span><span className="font-semibold text-(--cms-ink)">{i.label}</span><span className="block text-xs text-(--cms-muted)">{i.detail}</span></span><Badge tone={STATE_TONE[i.state]}>{i.state}</Badge></li>)}</ul>
                </div>
            )}

            {dialog?.kind === 'salary' && <SalaryDialog person={dialog.person} onClose={() => setDialog(null)} onDone={closeDialog} />}
            {dialog?.kind === 'advance' && <AdvanceDialog staff={staff.data.staff} onClose={() => setDialog(null)} onDone={closeDialog} notify={notify} />}
        </div>
    );
};

export default FinancePayrollCom;
