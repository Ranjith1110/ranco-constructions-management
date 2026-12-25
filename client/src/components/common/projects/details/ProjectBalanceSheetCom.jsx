import { useState } from 'react';
import { FiDownload, FiFileText } from 'react-icons/fi';
import { businessDate } from '../../leads/leadFormat';
import { formatDate, formatINR } from '../projectFormat';
import { projectApi } from '../projectApi';
import { saveBlob } from '../projectDownload';
import { messageOf, useResource } from '../projectHooks';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect, StatCard } from '../projectUi';
import { tr, useLanguage } from '../../../../i18n';
import { tv } from '../../../../i18n/values';

const pill = 'flex items-center gap-1.5 rounded-md border border-(--cms-line) bg-(--cms-surface) px-3 py-1.5 text-xs font-bold text-(--cms-ink-2) transition-colors hover:bg-(--cms-hover) disabled:opacity-60';
const RANGES = [['all', 'All time'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['this_week', 'This week'], ['last_7_days', 'Last 7 days'], ['this_month', 'This month'], ['custom', 'Custom range']];
// Where a ledger entry came from -> the project tab that holds the source record.
const SOURCES = { labour_payment: ['Labour payment', 'EMPLOYEES'], subcontract_payment: ['Subcontractor payment', 'SUBCONTRACTORS'], asset_posting: ['Equipment posting', 'EQUIPMENT'], change_order_receipt: ['Change order receipt', 'CHANGE ORDERS'], manual: ['Manual entry', null] };

const Line = ({ label, value, strong }) => {
    useLanguage();
    return (
    <div className={`flex items-baseline justify-between gap-3 py-1.5 text-[13px] ${strong ? 'border-t border-(--cms-line) font-bold text-(--cms-ink)' : 'text-(--cms-ink-2)'}`}>
        <span>{tv(label)}</span><span className="tabular-nums">{formatINR(value)}</span>
    </div>
);
};

const ProjectBalanceSheetCom = ({ project, notify, onOpenTab }) => {
    useLanguage();
    const [range, setRange] = useState('all');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const custom = range === 'custom';
    const ready = !custom || Boolean(from || to);
    const invalid = custom && from && to && to < from;
    const params = { range, ...(custom ? { from, to } : {}) };
    const { data, error, loading, reload } = useResource(
        async (signal) => (ready && !invalid ? projectApi.balanceSheet(project.id, params, signal) : null),
        [project.id, range, from, to],
    );
    const download = async (kind) => {
        try { saveBlob(await projectApi.balanceSheetExport(project.id, kind, params), `balance-sheet-${project.id}.${kind}`); } catch (e) { notify(messageOf(e), 'error'); }
    };

    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    const c = data?.cards;
    const l = data?.ledger;
    const periodNote = data ? (data.period.from || data.period.to ? `${data.period.label}: ${data.period.from ? formatDate(data.period.from) : 'start'} – ${data.period.to ? formatDate(data.period.to) : 'today'}` : 'All time') : '';

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-(--cms-line) pb-4">
                <div className="flex flex-wrap items-end gap-2">
                    <FilterSelect ariaLabel={tr('common:more.tc65ea4ae')} value={range} onChange={setRange} options={RANGES.map(([value, label]) => ({ value, label }))} />
                    {custom && (
                        <>
                            <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">{tr('common:shared.from')}<input type="date" aria-label={tr('common:shared.fromDate')} value={from} max={to || businessDate()} onChange={(e) => setFrom(e.target.value)} className="cms-field-control h-9 text-[13px]" /></label>
                            <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">{tr('common:shared.to')}<input type="date" aria-label={tr('common:shared.toDate')} value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="cms-field-control h-9 text-[13px]" /></label>
                        </>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    <button type="button" className={pill} disabled={!data} onClick={() => download('pdf')}><FiDownload size={12} /> {tr('common:shared.exportPdf')}</button>
                    <button type="button" className={pill} disabled={!data} onClick={() => download('xlsx')}><FiDownload size={12} /> {tr('common:shared.exportExcel')}</button>
                </div>
            </div>
            {invalid && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{tr('projects:ProjectBalanceSheetCom.theEndDateCannotBe')}</p>}
            {custom && !ready && <p className="text-[13px] text-(--cms-muted)">{tr('projects:ProjectBalanceSheetCom.chooseAStartOrEnd')}</p>}
            {loading && !data && ready && <p className="text-[13px] text-(--cms-muted)" role="status">{tr('projects:ProjectBalanceSheetCom.loadingBalanceSheet')}</p>}

            {data && (
                <>
                    <p className="text-xs text-(--cms-muted)">{tr('projects:ProjectBalanceSheetCom.showingContractFiguresAreFor', { periodNote, timezone: data.period.timezone })}</p>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <StatCard label={tr('projects:ProjectBalanceSheetCom.originalBudget')} value={formatINR(c.total_budget)} note={c.approved_variations ? tr('projects:ProjectBalanceSheetCom.revisedContract', { revised_contract: formatINR(c.revised_contract) }) : tr('projects:ProjectBalanceSheetCom.noApprovedVariations')} tone="text-(--cms-accent-text)" />
                        <StatCard label={tr('projects:ProjectBalanceSheetCom.moneyInPeriod')} value={formatINR(c.money_in)} note={tr('projects:ProjectBalanceSheetCom.clientReceiptsToDate', { client_receipts_to_date: formatINR(c.client_receipts_to_date) })} tone="text-(--cms-success)" />
                        <StatCard label={tr('projects:ProjectBalanceSheetCom.paymentsReleasedPeriod')} value={formatINR(c.money_out)} note={tr('projects:ProjectBalanceSheetCom.budgetRemaining', { budget_remaining: formatINR(c.budget_remaining) })} tone="text-(--cms-danger)" />
                        <StatCard label={tr('projects:ProjectBalanceSheetCom.closingCashBalance')} value={formatINR(c.cash_balance)} note={tr('projects:ProjectBalanceSheetCom.outstandingFromClient', { outstanding_from_client: formatINR(c.outstanding_from_client) })} />
                    </div>

                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                        <div className="cms-panel p-4">
                            <h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectBalanceSheetCom.paymentReleasedBreakdown')}</h3>
                            {data.breakdown.out.map((r) => <Line key={r.key} label={r.label} value={r.amount} />)}
                            <Line label={tr('projects:ProjectBalanceSheetCom.totalPaymentsReleased')} value={data.breakdown.total_out} strong />
                        </div>
                        <div className="cms-panel p-4">
                            <h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectBalanceSheetCom.receipts')}</h3>
                            {data.breakdown.in.map((r) => <Line key={r.key} label={r.label} value={r.amount} />)}
                            <Line label={tr('projects:ProjectBalanceSheetCom.totalReceipts')} value={data.breakdown.total_in} strong />
                            {data.variations.length > 0 && (
                                <p className="mt-3 text-xs text-(--cms-muted)">{tr('projects:msg.variationsInPeriod', { count: data.variations.length })}</p>
                            )}
                        </div>
                        <div className="cms-panel p-4">
                            <h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectBalanceSheetCom.subcontractorsAndCommitmentsNotCash')}</h3>
                            <Line label={tr('projects:ProjectBalanceSheetCom.executedContractValue')} value={data.subcontractors.commitments} />
                            <Line label={tr('projects:ProjectBalanceSheetCom.paidToSubcontractors')} value={data.subcontractors.paid} />
                            <Line label={tr('projects:ProjectBalanceSheetCom.subcontractorOutstanding')} value={data.subcontractors.outstanding} strong />
                            <Line label={tr('projects:ProjectBalanceSheetCom.earnedUnpaidLabourWages')} value={data.commitments.labour_earned_unpaid} />
                            <Line label={tr('projects:ProjectBalanceSheetCom.equipmentCostNotYetPosted')} value={data.commitments.equipment_unposted} />
                        </div>
                    </div>

                    <div className="cms-panel overflow-hidden">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--cms-line) px-4 py-3">
                            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-(--cms-muted)"><FiFileText size={12} /> {tr('projects:ProjectBalanceSheetCom.transactionLedger')} {tr('finance:msg.entries', { count: l.rows.length })}</h3>
                            <Badge tone={data.reconciled ? 'success' : 'danger'}>{data.reconciled ? tr('projects:ProjectBalanceSheetCom.reconciled') : tr('projects:ProjectBalanceSheetCom.doesNotReconcile')}</Badge>
                        </div>
                        <div className="custom-scrollbar overflow-x-auto">
                            <table className="w-full min-w-[760px] text-start text-[13px]">
                                <thead className="bg-(--cms-subtle) text-xs text-(--cms-muted)">
                                    <tr>
                                        <th className="px-4 py-2.5 font-semibold">{tr('common:shared.date')}</th><th className="px-4 py-2.5 font-semibold">{tr('common:shared.voucher')}</th><th className="px-4 py-2.5 font-semibold">{tr('projects:ProjectBalanceSheetCom.particulars')}</th><th className="px-4 py-2.5 font-semibold">{tr('common:shared.category')}</th>
                                        <th className="px-4 py-2.5 text-end font-semibold">{tr('projects:ProjectBalanceSheetCom.debit')}</th><th className="px-4 py-2.5 text-end font-semibold">{tr('projects:ProjectBalanceSheetCom.credit')}</th><th className="px-4 py-2.5 text-end font-semibold">{tr('projects:ProjectBalanceSheetCom.balance')}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-(--cms-line)">
                                    <tr className="font-semibold text-(--cms-ink)"><td className="px-4 py-2.5" colSpan={6}>{tr('common:shared.openingBalance')}</td><td className="px-4 py-2.5 text-end tabular-nums">{formatINR(l.opening_balance)}</td></tr>
                                    {l.rows.map((r) => {
                                        const [sourceLabel, tab] = SOURCES[r.source_module] ?? [r.source_module ?? tr('projects:ProjectBalanceSheetCom.legacyEntry'), null];
                                        return (
                                            <tr key={r.id}>
                                                <td className="whitespace-nowrap px-4 py-2.5">{formatDate(r.date)}</td>
                                                <td className="whitespace-nowrap px-4 py-2.5 font-medium">{r.voucher_no}</td>
                                                <td className="px-4 py-2.5">
                                                    <span className="break-words text-(--cms-ink)">{r.particulars}</span>
                                                    <span className="block text-xs text-(--cms-muted)">
                                                        {tab && onOpenTab ? <button type="button" className="font-semibold text-(--cms-accent-text) hover:underline" onClick={() => onOpenTab(tab)}>{sourceLabel}</button> : sourceLabel}
                                                        {r.party ? ` · ${r.party}` : ''}{r.reference ? ` · Ref ${r.reference}` : ''}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-2.5">{r.category_label}</td>
                                                <td className="px-4 py-2.5 text-end tabular-nums text-(--cms-danger)">{r.debit ? formatINR(r.debit) : '—'}</td>
                                                <td className="px-4 py-2.5 text-end tabular-nums text-(--cms-success)">{r.credit ? formatINR(r.credit) : '—'}</td>
                                                <td className="px-4 py-2.5 text-end font-semibold tabular-nums">{formatINR(r.running_balance)}</td>
                                            </tr>
                                        );
                                    })}
                                    <tr className="bg-(--cms-subtle) font-bold text-(--cms-ink)">
                                        <td className="px-4 py-2.5" colSpan={4}>{tr('projects:ProjectBalanceSheetCom.periodTotalsClosingBalance')}</td>
                                        <td className="px-4 py-2.5 text-end tabular-nums">{formatINR(l.total_debits)}</td><td className="px-4 py-2.5 text-end tabular-nums">{formatINR(l.total_credits)}</td><td className="px-4 py-2.5 text-end tabular-nums">{formatINR(l.closing_balance)}</td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                        {l.rows.length === 0 && <div className="p-4"><EmptyPanel title={tr('projects:ProjectBalanceSheetCom.noTransactionsInThisPeriod')}>{range === 'all' ? tr('projects:ProjectBalanceSheetCom.receiptsAndPaymentsRecordedFor') : tr('projects:ProjectBalanceSheetCom.theOpeningBalanceAboveIs')}</EmptyPanel></div>}
                    </div>
                </>
            )}
        </div>
    );
};

export default ProjectBalanceSheetCom;
