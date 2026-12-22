import { useState } from 'react';
import { FiDownload, FiFileText } from 'react-icons/fi';
import { businessDate } from '../../leads/leadFormat';
import { formatDate, formatINR } from '../projectFormat';
import { projectApi } from '../projectApi';
import { saveBlob } from '../projectDownload';
import { messageOf, useResource } from '../projectHooks';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect, StatCard } from '../projectUi';

const pill = 'flex items-center gap-1.5 rounded-md border border-(--cms-line) bg-(--cms-surface) px-3 py-1.5 text-xs font-bold text-(--cms-ink-2) transition-colors hover:bg-(--cms-hover) disabled:opacity-60';
const RANGES = [['all', 'All time'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['this_week', 'This week'], ['last_7_days', 'Last 7 days'], ['this_month', 'This month'], ['custom', 'Custom range']];
// Where a ledger entry came from -> the project tab that holds the source record.
const SOURCES = { labour_payment: ['Labour payment', 'EMPLOYEES'], subcontract_payment: ['Subcontractor payment', 'SUBCONTRACTORS'], asset_posting: ['Equipment posting', 'EQUIPMENT'], change_order_receipt: ['Change order receipt', 'CHANGE ORDERS'], manual: ['Manual entry', null] };

const Line = ({ label, value, strong }) => (
    <div className={`flex items-baseline justify-between gap-3 py-1.5 text-[13px] ${strong ? 'border-t border-(--cms-line) font-bold text-(--cms-ink)' : 'text-(--cms-ink-2)'}`}>
        <span>{label}</span><span className="tabular-nums">{formatINR(value)}</span>
    </div>
);

const ProjectBalanceSheetCom = ({ project, notify, onOpenTab }) => {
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
                    <FilterSelect ariaLabel="Date range" value={range} onChange={setRange} options={RANGES.map(([value, label]) => ({ value, label }))} />
                    {custom && (
                        <>
                            <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">From<input type="date" aria-label="From date" value={from} max={to || businessDate()} onChange={(e) => setFrom(e.target.value)} className="cms-field-control h-9 text-[13px]" /></label>
                            <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">To<input type="date" aria-label="To date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="cms-field-control h-9 text-[13px]" /></label>
                        </>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    <button type="button" className={pill} disabled={!data} onClick={() => download('pdf')}><FiDownload size={12} /> Export PDF</button>
                    <button type="button" className={pill} disabled={!data} onClick={() => download('xlsx')}><FiDownload size={12} /> Export Excel</button>
                </div>
            </div>
            {invalid && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">The end date cannot be before the start date.</p>}
            {custom && !ready && <p className="text-[13px] text-(--cms-muted)">Choose a start or end date to filter the ledger.</p>}
            {loading && !data && ready && <p className="text-[13px] text-(--cms-muted)" role="status">Loading balance sheet…</p>}

            {data && (
                <>
                    <p className="text-xs text-(--cms-muted)">Showing {periodNote} · {data.period.timezone}. Contract figures are for the whole project; cash figures are for the selected period.</p>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <StatCard label="Original budget" value={formatINR(c.total_budget)} note={c.approved_variations ? `Revised contract ${formatINR(c.revised_contract)}` : 'No approved variations'} tone="text-(--cms-accent-text)" />
                        <StatCard label="Money in (period)" value={formatINR(c.money_in)} note={`Client receipts to date ${formatINR(c.client_receipts_to_date)}`} tone="text-(--cms-success)" />
                        <StatCard label="Payments released (period)" value={formatINR(c.money_out)} note={`Budget remaining ${formatINR(c.budget_remaining)}`} tone="text-(--cms-danger)" />
                        <StatCard label="Closing cash balance" value={formatINR(c.cash_balance)} note={`Outstanding from client ${formatINR(c.outstanding_from_client)}`} />
                    </div>

                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                        <div className="cms-panel p-4">
                            <h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">Payment released breakdown</h3>
                            {data.breakdown.out.map((r) => <Line key={r.key} label={r.label} value={r.amount} />)}
                            <Line label="Total payments released" value={data.breakdown.total_out} strong />
                        </div>
                        <div className="cms-panel p-4">
                            <h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">Receipts</h3>
                            {data.breakdown.in.map((r) => <Line key={r.key} label={r.label} value={r.amount} />)}
                            <Line label="Total receipts" value={data.breakdown.total_in} strong />
                            {data.variations.length > 0 && (
                                <p className="mt-3 text-xs text-(--cms-muted)">{data.variations.length} approved variation{data.variations.length === 1 ? '' : 's'} in this period adjust the contract only — they are not cash.</p>
                            )}
                        </div>
                        <div className="cms-panel p-4">
                            <h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">Subcontractors and commitments (not cash)</h3>
                            <Line label="Executed contract value" value={data.subcontractors.commitments} />
                            <Line label="Paid to subcontractors" value={data.subcontractors.paid} />
                            <Line label="Subcontractor outstanding" value={data.subcontractors.outstanding} strong />
                            <Line label="Earned, unpaid labour wages" value={data.commitments.labour_earned_unpaid} />
                            <Line label="Equipment cost not yet posted" value={data.commitments.equipment_unposted} />
                        </div>
                    </div>

                    <div className="cms-panel overflow-hidden">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--cms-line) px-4 py-3">
                            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-(--cms-muted)"><FiFileText size={12} /> Transaction ledger · {l.rows.length} {l.rows.length === 1 ? 'entry' : 'entries'}</h3>
                            <Badge tone={data.reconciled ? 'success' : 'danger'}>{data.reconciled ? 'Reconciled' : 'Does not reconcile'}</Badge>
                        </div>
                        <div className="custom-scrollbar overflow-x-auto">
                            <table className="w-full min-w-[760px] text-left text-[13px]">
                                <thead className="bg-(--cms-subtle) text-xs text-(--cms-muted)">
                                    <tr>
                                        <th className="px-4 py-2.5 font-semibold">Date</th><th className="px-4 py-2.5 font-semibold">Voucher</th><th className="px-4 py-2.5 font-semibold">Particulars</th><th className="px-4 py-2.5 font-semibold">Category</th>
                                        <th className="px-4 py-2.5 text-right font-semibold">Debit</th><th className="px-4 py-2.5 text-right font-semibold">Credit</th><th className="px-4 py-2.5 text-right font-semibold">Balance</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-(--cms-line)">
                                    <tr className="font-semibold text-(--cms-ink)"><td className="px-4 py-2.5" colSpan={6}>Opening balance</td><td className="px-4 py-2.5 text-right tabular-nums">{formatINR(l.opening_balance)}</td></tr>
                                    {l.rows.map((r) => {
                                        const [sourceLabel, tab] = SOURCES[r.source_module] ?? [r.source_module ?? 'Legacy entry', null];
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
                                                <td className="px-4 py-2.5 text-right tabular-nums text-(--cms-danger)">{r.debit ? formatINR(r.debit) : '—'}</td>
                                                <td className="px-4 py-2.5 text-right tabular-nums text-(--cms-success)">{r.credit ? formatINR(r.credit) : '—'}</td>
                                                <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatINR(r.running_balance)}</td>
                                            </tr>
                                        );
                                    })}
                                    <tr className="bg-(--cms-subtle) font-bold text-(--cms-ink)">
                                        <td className="px-4 py-2.5" colSpan={4}>Period totals / closing balance</td>
                                        <td className="px-4 py-2.5 text-right tabular-nums">{formatINR(l.total_debits)}</td><td className="px-4 py-2.5 text-right tabular-nums">{formatINR(l.total_credits)}</td><td className="px-4 py-2.5 text-right tabular-nums">{formatINR(l.closing_balance)}</td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                        {l.rows.length === 0 && <div className="p-4"><EmptyPanel title="No transactions in this period">{range === 'all' ? 'Receipts and payments recorded for this project will appear here.' : 'The opening balance above is carried forward unchanged.'}</EmptyPanel></div>}
                    </div>
                </>
            )}
        </div>
    );
};

export default ProjectBalanceSheetCom;
