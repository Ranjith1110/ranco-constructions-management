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
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const TABS = ['RUNS', 'STAFF SALARIES', 'ADVANCES', 'READINESS'];
const TONE = { draft: 'neutral', calculated: 'info', reviewed: 'info', processed: 'warning', partially_paid: 'warning', paid: 'success', cancelled: 'danger' };
const STATE_TONE = { available: 'success', partial: 'warning', missing: 'danger' };
const label = (s) => s.replace('_', ' ');

const RunDetail = ({ id, staff, notify, onChanged }) => {
    useLanguage();
    const [version, setVersion] = useState(0);
    const [dialog, setDialog] = useState(null);
    const [confirm, setConfirm] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const { data, error: loadError, reload } = useResource((signal) => companyFinanceApi.run(id, signal), [id, version]);
    const done = async () => { setDialog(null); setConfirm(null); setBusy(false); setVersion((n) => n + 1); await onChanged(); };
    if (loadError && !data) return <ErrorNotice message={loadError} onRetry={reload} />;
    if (!data) return <p className="text-[13px] text-(--cms-muted)" role="status">{tr('finance:FinancePayrollCom.loadingRun')}</p>;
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
                <h3 className="text-sm font-bold text-(--cms-ink)">{tr('finance:FinancePayrollCom.run', { month: run.month })} <Badge tone={TONE[run.status]}>{tv(label(run.status))}</Badge></h3>
                <div className="flex flex-wrap gap-2">
                    {['draft', 'calculated', 'reviewed'].includes(run.status) && <Button text={run.status === 'draft' ? tr('finance:FinancePayrollCom.calculate') : tr('finance:FinancePayrollCom.recalculate')} variant="secondary" disabled={busy} onClick={() => act('calculate', {}, tr('common:more.t1197eb53'))} />}
                    {run.status === 'calculated' && <Button text={tr('finance:FinancePayrollCom.markReviewed')} variant="secondary" disabled={busy} onClick={() => act('review', {}, tr('common:more.t20f44daf'))} />}
                    {run.status === 'reviewed' && <Button text={tr('finance:FinancePayrollCom.processRun')} variant="primary" disabled={busy} onClick={() => setConfirm('process')} />}
                    {['draft', 'calculated', 'reviewed', 'processed'].includes(run.status) && <Button text={tr('finance:FinancePayrollCom.cancelRun')} variant="danger" disabled={busy} onClick={() => setConfirm('cancel')} />}
                </div>
            </div>
            <FormErrorLine message={error} />
            <dl className="grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-5">
                {[['Staff', run.staff_count, true], ['Base salary', run.total_base_salary], ['Deductions', run.total_deductions], ['Net salary', run.total_net_salary], ['Paid', run.paid], ['Outstanding', run.outstanding]].map(([k, v, plain]) => (
                    <div key={k}><dt className="text-(--cms-muted)">{k}</dt><dd className="font-semibold">{plain ? v : <Money value={v} />}</dd></div>
                ))}
            </dl>
            {run.status === 'processed' && <p className="text-xs text-(--cms-muted)">{tr('finance:FinancePayrollCom.processedDoesNotMeanPaid')}</p>}
            {lines.length === 0 ? <EmptyPanel title={tr('finance:FinancePayrollCom.noSalaryLinesYet')}>{tr('finance:FinancePayrollCom.calculateTheRunToPull')}</EmptyPanel> : (
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] border-collapse">
                        <thead><tr className="border-b border-(--cms-line)"><Th>{tr('common:shared.staff')}</Th><Th right>{tr('finance:FinancePayrollCom.base')}</Th><Th right>{tr('finance:FinancePayrollCom.deduction')}</Th><Th right>{tr('finance:FinancePayrollCom.advanceRecovery')}</Th><Th right>{tr('finance:FinancePayrollCom.net')}</Th><Th right>{tr('common:shared.paid')}</Th><Th right>{tr('common:shared.unpaid')}</Th><Th>{tr('common:shared.action')}</Th></tr></thead>
                        <tbody>{lines.map((l) => (
                            <tr key={l.id} className="border-b border-(--cms-line)">
                                <td className={td}>{l.name}{l.snapshot?.joined_during_month && <span className="block text-xs text-(--cms-warning)">{tr('finance:FinancePayrollCom.joinedThisMonthReviewThe')}</span>}{l.deduction_reason && <span className="block text-xs text-(--cms-muted)">{l.deduction_reason}</span>}</td>
                                <td className={`${td} text-end`}><Money value={l.base_salary} /></td><td className={`${td} text-end`}><Money value={l.manual_deduction} /></td><td className={`${td} text-end`}><Money value={l.advance_recovery} /></td>
                                <td className={`${td} text-end font-semibold`}><Money value={l.net_salary} /></td><td className={`${td} text-end`}><Money value={l.paid_amount} /></td><td className={`${td} text-end`}><Money value={l.outstanding} /></td>
                                <td className={td}>
                                    {editable && <button type="button" className={pill} onClick={() => setDialog({ kind: 'line', line: l })}>{tr('finance:FinancePayrollCom.adjust')}</button>}
                                    {payable && l.outstanding > 0 && <button type="button" className={pill} onClick={() => setDialog({ kind: 'pay', line: l })}>{tr('finance:FinancePayrollCom.pay')}</button>}
                                </td>
                            </tr>
                        ))}</tbody>
                    </table>
                </div>
            )}
            {payments.length > 0 && (
                <div>
                    <h4 className="mb-1 text-xs font-semibold text-(--cms-muted)">{tr('finance:FinancePayrollCom.salaryPayments')}</h4>
                    <ul className="text-[13px] text-(--cms-ink-2)">{payments.map((p) => <li key={p.id} className="flex flex-wrap justify-between gap-2 border-b border-(--cms-line) py-1"><span>{p.name} · {formatDate(p.paid_on)} · {tv(p.payment_mode)} · {p.voucher_no}</span><Money value={p.amount} /></li>)}</ul>
                </div>
            )}
            {dialog?.kind === 'line' && <LineDialog line={dialog.line} balance={balance(dialog.line.user_id)} onClose={() => setDialog(null)} onDone={done} />}
            {dialog?.kind === 'pay' && <PayDialog line={dialog.line} onClose={() => setDialog(null)} onDone={done} notify={notify} />}
            {confirm === 'process' && <ConfirmDialog id="process-title" title={tr('finance:FinancePayrollCom.processThisPayrollRun')} confirmText={tr('common:more.t8fa0fccb')} busy={busy} onConfirm={() => act('process', {}, tr('common:more.t8b650e3d'))} onCancel={() => setConfirm(null)}>{tr('finance:FinancePayrollCom.theSalaryLinesAreFrozen')}</ConfirmDialog>}
            {confirm === 'cancel' && <ConfirmDialog id="cancel-run-title" title={tr('finance:FinancePayrollCom.cancelThisPayrollRun')} confirmText={tr('common:more.t83dc24e1')} busy={busy} onConfirm={() => act('cancel', { reason: tr('common:more.teae15761') }, tr('common:more.td35c8b38'))} onCancel={() => setConfirm(null)}>{tr('finance:FinancePayrollCom.aRunWithSalaryPayments')}</ConfirmDialog>}
        </div>
    );
};

const FormErrorLine = ({ message }) => {
    useLanguage();
    return (message ? <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{message}</p> : null);
};

const FinancePayrollCom = () => {
    useLanguage();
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
            setSelected(res.run.id); await refresh(); notify(res.created ? tr('finance:FinancePayrollCom.payrollRunCreated') : tr('finance:FinancePayrollCom.runAlreadyExists'));
        } catch (e) { setCreateError(messageOf(e)); }
        setCreating(false);
    };

    const header = (
        <div className="cms-feature-header flex flex-col gap-2">
            <button type="button" onClick={() => navigate(rolePath('/finance'), { replace: true })} className="mb-2 flex w-max items-center gap-2 text-xs font-semibold text-(--cms-muted) transition-colors hover:text-(--cms-accent-text)"><FiArrowLeft size={12} className="rtl:-scale-x-100" /> {tr('finance:FinancePayrollCom.backToFinance')}</button>
            <h1 className="text-(--cms-ink)">{tr('finance:FinancePayrollCom.payroll')}</h1>
            <p className="mt-1 text-[12px] font-medium text-(--cms-muted)">{tr('finance:FinancePayrollCom.companyStaffSalariesSeparateFrom')}</p>
        </div>
    );
    const blocked = runs.error && !runs.data;
    if (blocked) return <div className="cms-page flex w-full flex-col">{header}<ErrorNotice message={runs.error} onRetry={runs.reload} /></div>;
    if (!runs.data || !staff.data) return <div className="cms-page flex w-full flex-col">{header}<p className="text-[13px] text-(--cms-muted)" role="status">{tr('finance:FinancePayrollCom.loadingPayroll')}</p></div>;
    const readiness = pre.data;

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            {header}
            {readiness && (
                <div className="rounded-md border border-(--cms-warning-line) bg-(--cms-warning-bg) p-3 text-xs text-(--cms-ink-2)" role="note">
                    <p className="font-semibold">{tr('finance:FinancePayrollCom.attendanceBasedDeductionsAreNot')}</p>
                    <p className="mt-1">{readiness.blocking}</p>
                </div>
            )}
            <div className="custom-scrollbar flex overflow-x-auto border-b border-(--cms-line)" role="tablist" aria-label={tr('finance:FinancePayrollCom.payrollSections')}>
                {TABS.map((t) => (
                    <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`cms-tab shrink-0 border-b-2 px-5 py-3.5 text-xs font-semibold transition-colors ${tab === t ? 'border-primary text-(--cms-accent-text)' : 'border-transparent text-(--cms-muted) hover:text-(--cms-ink)'}`}>{t.charAt(0) + t.slice(1).toLowerCase()}</button>
                ))}
            </div>

            {tab === 'RUNS' && (
                <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-end gap-3">
                        <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">{tr('finance:FinancePayrollCom.payrollMonth')}<input type="month" aria-label={tr('finance:FinancePayrollCom.payrollMonth')} value={month} max={businessDate().slice(0, 7)} onChange={(e) => setMonth(e.target.value)} className="cms-field-control h-9 text-[13px]" /></label>
                        <Button text={creating ? tr('common:shared.creating') : tr('finance:FinancePayrollCom.newPayrollRun')} variant="primary" onClick={create} disabled={creating || !month} />
                    </div>
                    <FormErrorLine message={createError} />
                    {runs.data.runs.length === 0 ? <EmptyPanel title={tr('finance:FinancePayrollCom.noPayrollRuns')}>{tr('finance:FinancePayrollCom.chooseAMonthAndCreate')}</EmptyPanel> : (
                        <div className="cms-panel overflow-x-auto">
                            <table className="w-full min-w-[720px] border-collapse">
                                <thead><tr className="border-b border-(--cms-line)"><Th>{tr('finance:FinancePayrollCom.month')}</Th><Th>{tr('common:shared.status')}</Th><Th right>{tr('common:shared.staff')}</Th><Th right>{tr('finance:FinancePayrollCom.baseSalary')}</Th><Th right>{tr('finance:FinancePayrollCom.deductions')}</Th><Th right>{tr('finance:FinancePayrollCom.netSalary')}</Th><Th right>{tr('common:shared.paid')}</Th><Th right>{tr('common:shared.outstanding')}</Th></tr></thead>
                                <tbody>{runs.data.runs.map((r) => (
                                    <tr key={r.id} className={`cursor-pointer border-b border-(--cms-line) hover:bg-(--cms-hover) ${selected === r.id ? 'bg-(--cms-selection)' : ''}`} onClick={() => setSelected(r.id)}>
                                        <td className={td}><button type="button" className="font-semibold text-(--cms-accent-text) hover:underline" onClick={() => setSelected(r.id)} aria-label={tr('finance:FinancePayrollCom.openPayrollRun', { month: r.month })}>{r.month}</button></td>
                                        <td className={td}><Badge tone={TONE[r.status]}>{tv(label(r.status))}</Badge></td><td className={`${td} text-end`}>{r.staff_count}</td>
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
                        <thead><tr className="border-b border-(--cms-line)"><Th>{tr('common:shared.staff')}</Th><Th>{tr('common:shared.role')}</Th><Th>{tr('finance:FinancePayrollCom.joined')}</Th><Th>{tr('common:shared.status')}</Th><Th right>{tr('finance:FinancePayrollCom.monthlySalary')}</Th><Th>{tr('finance:FinancePayrollCom.effectiveFrom')}</Th><Th>{tr('common:shared.action')}</Th></tr></thead>
                        <tbody>{staff.data.staff.map((s) => (
                            <tr key={s.id} className="border-b border-(--cms-line)"><td className={td}>{s.name}</td><td className={td}>{s.role.replace('_', ' ')}</td><td className={td}>{s.joining_date ? formatDate(s.joining_date) : tr('common:shared.notRecorded')}</td><td className={td}><Badge tone={s.status === 'active' ? 'success' : 'neutral'}>{tv(s.status)}</Badge></td>
                                <td className={`${td} text-end`}>{s.monthly_salary ? <Money value={s.monthly_salary} /> : <span className="text-(--cms-muted)">{tr('finance:FinancePayrollCom.notSet')}</span>}</td><td className={td}>{s.effective_from ? formatDate(s.effective_from) : '—'}</td>
                                <td className={td}><button type="button" className={pill} onClick={() => setDialog({ kind: 'salary', person: s })}>{s.monthly_salary ? tr('finance:FinancePayrollCom.change') : tr('finance:FinancePayrollCom.setSalary')}</button></td></tr>
                        ))}</tbody>
                    </table>
                </div>
            )}

            {tab === 'ADVANCES' && advances.data && (
                <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-center justify-between gap-2"><p className="max-w-2xl text-xs text-(--cms-muted)">{advances.data.note}</p><Button text={tr('finance:FinancePayrollCom.recordAdvance')} variant="danger" onClick={() => setDialog({ kind: 'advance' })} /></div>
                    {advances.data.balances.length > 0 && (
                        <div className="cms-panel p-4"><h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">{tr('finance:FinancePayrollCom.outstandingAdvanceBalances')}</h3>{advances.data.balances.map((b) => <div key={b.user_id} className="flex justify-between py-1 text-[13px]"><span>{b.name}</span><Money value={b.outstanding} /></div>)}</div>
                    )}
                    {advances.data.advances.length === 0 ? <EmptyPanel title={tr('finance:FinancePayrollCom.noStaffAdvances')}>{tr('finance:FinancePayrollCom.recordedAdvancesAppearHereAnd')}</EmptyPanel> : (
                        <div className="cms-panel overflow-x-auto">
                            <table className="w-full min-w-[640px] border-collapse">
                                <thead><tr className="border-b border-(--cms-line)"><Th>{tr('common:shared.date')}</Th><Th>{tr('common:shared.staff')}</Th><Th>{tr('common:shared.voucher')}</Th><Th>{tr('finance:FinancePayrollCom.method')}</Th><Th right>{tr('common:shared.amount')}</Th><Th>{tr('finance:FinancePayrollCom.recordedBy')}</Th></tr></thead>
                                <tbody>{advances.data.advances.map((a) => <tr key={a.id} className="border-b border-(--cms-line)"><td className={td}>{formatDate(a.advance_date)}</td><td className={td}>{a.name}</td><td className={td}>{a.voucher_no}</td><td className={td}>{tv(a.payment_mode)}</td><td className={`${td} text-end`}><Money value={a.amount} /></td><td className={td}>{a.recorded_by_name ?? '—'}</td></tr>)}</tbody>
                            </table>
                        </div>
                    )}
                </div>
            )}

            {tab === 'READINESS' && readiness && (
                <div className="cms-panel p-4">
                    <h2 className="mb-2 text-sm font-bold text-(--cms-ink)">{tr('finance:FinancePayrollCom.payrollPrerequisites')}</h2>
                    <ul className="divide-y divide-(--cms-line)">{readiness.items.map((i) => <li key={i.key} className="flex flex-wrap items-start justify-between gap-2 py-2 text-[13px]"><span><span className="font-semibold text-(--cms-ink)">{tv(i.label)}</span><span className="block text-xs text-(--cms-muted)">{i.detail}</span></span><Badge tone={STATE_TONE[i.state]}>{i.state}</Badge></li>)}</ul>
                </div>
            )}

            {dialog?.kind === 'salary' && <SalaryDialog person={dialog.person} onClose={() => setDialog(null)} onDone={closeDialog} />}
            {dialog?.kind === 'advance' && <AdvanceDialog staff={staff.data.staff} onClose={() => setDialog(null)} onDone={closeDialog} notify={notify} />}
        </div>
    );
};

export default FinancePayrollCom;
