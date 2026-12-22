import { useState } from 'react';
import { FiDownload, FiPrinter } from 'react-icons/fi';
import { Link } from 'react-router-dom';
import { useRolePath } from '../roleContext';
import { useDebounced } from '../leads/leadHooks';
import { formatDate } from '../projects/projectFormat';
import { saveBlob } from '../projects/projectDownload';
import { messageOf, useResource } from '../projects/projectHooks';
import { EmptyPanel, ErrorNotice, FilterSelect, StatCard } from '../projects/projectUi';
import { companyFinanceApi } from './companyFinanceApi';
import { Money, Pager, RangeFilter, Th } from './financeShared';
import { pill, periodNote, td } from './financeConstants';

const CATEGORIES = [['', 'All categories'], ['client_receipt', 'Client receipts'], ['change_order_receipt', 'Change order receipts'], ['vendor', 'Vendor payments'], ['labour', 'Labour payments'], ['subcontractor', 'Subcontractor payments'], ['equipment', 'Equipment expenses'], ['site_expense', 'Direct site expenses'], ['staff_payroll', 'Staff salaries'], ['staff_advance', 'Staff advances'], ['other_expense', 'Other expenses'], ['reversal', 'Reversals']];

const Line = ({ label, value, strong }) => (
    <div className={`flex items-baseline justify-between gap-3 py-1.5 text-[13px] ${strong ? 'border-t border-(--cms-line) font-bold text-(--cms-ink)' : 'text-(--cms-ink-2)'}`}><span>{label}</span><Money value={value} /></div>
);

const CompanyBalanceSheet = ({ projects, notify }) => {
    const rolePath = useRolePath();
    const [range, setRange] = useState('all');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [project, setProject] = useState('');
    const [category, setCategory] = useState('');
    const [direction, setDirection] = useState('');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const text = useDebounced(search, 300);
    const custom = range === 'custom';
    const ready = !custom || Boolean(from || to);
    const invalid = custom && from && to && to < from;
    const filters = { range, ...(custom ? { from, to } : {}), project_id: project, category, direction, search: text };
    const { data, error, loading, reload } = useResource((signal) => (ready && !invalid ? companyFinanceApi.balanceSheet({ ...filters, page, limit: 25 }, signal) : null), [range, from, to, project, category, direction, text, page]);
    const reset = (fn) => (value) => { fn(value); setPage(1); };
    const download = async (kind) => {
        try { saveBlob(await companyFinanceApi.balanceSheetExport(kind, filters), `company-balance-sheet.${kind}`); } catch (e) { notify(messageOf(e), 'error'); }
    };
    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    const c = data?.cards;
    const l = data?.ledger;

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-(--cms-line) pb-4">
                <div className="flex flex-wrap items-end gap-2">
                    <RangeFilter range={range} setRange={reset(setRange)} from={from} setFrom={reset(setFrom)} to={to} setTo={reset(setTo)} />
                    <FilterSelect ariaLabel="Project" value={project} onChange={reset(setProject)} options={[{ value: '', label: 'All projects' }, ...projects.map((p) => ({ value: String(p.id), label: p.name }))]} />
                </div>
                <div className="flex items-center gap-2 print:hidden">
                    <button type="button" className={pill} onClick={() => window.print()}><FiPrinter size={12} /> Print</button>
                    <button type="button" className={pill} disabled={!data} onClick={() => download('pdf')}><FiDownload size={12} /> Export PDF</button>
                    <button type="button" className={pill} disabled={!data} onClick={() => download('xlsx')}><FiDownload size={12} /> Export Excel</button>
                </div>
            </div>
            {invalid && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">The end date cannot be before the start date.</p>}
            {custom && !ready && <p className="text-[13px] text-(--cms-muted)">Choose a start or end date to filter the ledger.</p>}
            {loading && !data && ready && <p className="text-[13px] text-(--cms-muted)" role="status">Loading balance sheet…</p>}

            {data && (
                <>
                    <p className="text-xs text-(--cms-muted)">{data.report_type} Showing {periodNote(data.period)} · {data.timezone}. Contract and invoice figures cover the selected projects; cash figures cover the selected period.</p>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <StatCard label="Total contract value" value={<Money value={c.total_contract_value} />} note={`Revised ${c.revised_contract_value.toLocaleString('en-IN')}`} tone="text-(--cms-accent-text)" />
                        <StatCard label="Client payments received" value={<Money value={c.client_payments_received} />} note="All time, selected projects" tone="text-(--cms-success)" />
                        <StatCard label="Total outgoing (period)" value={<Money value={c.total_outgoing} />} note="Net of reversals" tone="text-(--cms-danger)" />
                        <StatCard label="Net cash (period)" value={<Money value={c.net_cash} />} note={`Closing ledger balance ${l.closing_balance.toLocaleString('en-IN')}`} />
                        <StatCard label="Outstanding invoices" value={<Money value={c.outstanding_invoices} />} note="Issued, unpaid balance" />
                        <StatCard label="Outstanding vendor obligations" value={<Money value={c.outstanding_vendor_obligations} />} note="Issued POs less payments" />
                        <StatCard label="Labour Earned, Unpaid" value={<Money value={data.commitments.labour_earned_unpaid} />} note="Commitment, not cash" />
                        <StatCard label="Subcontract outstanding" value={<Money value={data.commitments.subcontractor_outstanding} />} note="Commitment, not cash" />
                    </div>

                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                        <div className="cms-panel p-4">
                            <h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">Opening to closing</h3>
                            <Line label="Opening balance" value={l.opening_balance} />
                            <Line label="Credits (money in)" value={l.total_credits} />
                            <Line label="Debits (money out)" value={-l.total_debits} />
                            <Line label="Closing balance" value={l.closing_balance} strong />
                            <p className="mt-2 text-[11px] text-(--cms-muted)">Not a bank balance: no bank reconciliation exists.</p>
                        </div>
                        <div className="cms-panel p-4">
                            <h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">Money out by category</h3>
                            {data.breakdown.out.length === 0 ? <p className="text-[13px] text-(--cms-muted)">No payments in this period.</p> : data.breakdown.out.map((r) => <Line key={r.key} label={r.label} value={r.amount} />)}
                        </div>
                        <div className="cms-panel p-4">
                            <h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">Money in by category</h3>
                            {data.breakdown.in.length === 0 ? <p className="text-[13px] text-(--cms-muted)">No receipts in this period.</p> : data.breakdown.in.map((r) => <Line key={r.key} label={r.label} value={r.amount} />)}
                        </div>
                    </div>

                    <section className="cms-panel overflow-hidden" aria-labelledby="ledger-title">
                        <div className="flex flex-wrap items-end justify-between gap-2 p-4">
                            <h2 id="ledger-title" className="text-sm font-bold text-(--cms-ink)">Company ledger</h2>
                            <div className="flex flex-wrap gap-2 print:hidden">
                                <input type="search" aria-label="Search ledger" placeholder="Search voucher, reference, party…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="cms-field-control h-9 w-56 text-[13px]" />
                                <FilterSelect ariaLabel="Category" value={category} onChange={reset(setCategory)} options={CATEGORIES.map(([value, label]) => ({ value, label }))} />
                                <FilterSelect ariaLabel="Direction" value={direction} onChange={reset(setDirection)} options={[{ value: '', label: 'Credits and debits' }, { value: 'CREDIT', label: 'Credits only' }, { value: 'DEBIT', label: 'Debits only' }]} />
                            </div>
                        </div>
                        {l.rows.length === 0 ? (
                            <EmptyPanel title="No transactions">No ledger entries match these filters.</EmptyPanel>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[980px] border-collapse">
                                    <caption className="sr-only">Company cash ledger</caption>
                                    <thead><tr className="border-b border-(--cms-line)"><Th>Date</Th><Th>Voucher</Th><Th>Project</Th><Th>Source</Th><Th>Description</Th><Th right>Credit</Th><Th right>Debit</Th><Th right>Running balance</Th><Th>Recorded by</Th></tr></thead>
                                    <tbody>
                                        {l.rows.map((r) => (
                                            <tr key={r.key} className="border-b border-(--cms-line)">
                                                <td className={`${td} whitespace-nowrap`}>{formatDate(r.date)}</td>
                                                <td className={`${td} whitespace-nowrap`}>{r.voucher_no}{r.reference && <span className="block text-xs text-(--cms-muted)">Ref {r.reference}</span>}</td>
                                                <td className={td}>{r.project_id ? <Link className="text-(--cms-accent-text) hover:underline" to={rolePath(`/projects/${r.project_id}/finance`)}>{r.project_name}</Link> : r.project_name}</td>
                                                <td className={td}>{r.source}</td>
                                                <td className={`${td} max-w-[260px]`}>{r.description}{r.party && <span className="block text-xs text-(--cms-muted)">{r.party}</span>}</td>
                                                <td className={`${td} text-end`}>{r.credit ? <Money value={r.credit} tone="text-(--cms-success)" /> : ''}</td>
                                                <td className={`${td} text-end`}>{r.debit ? <Money value={r.debit} tone="text-(--cms-danger)" /> : ''}</td>
                                                <td className={`${td} text-end font-semibold`}><Money value={r.running_balance} /></td>
                                                <td className={td}>{r.recorded_by_name ?? '—'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                        <Pager page={l.page} pages={l.pages} total={l.total} onPage={setPage} />
                    </section>
                </>
            )}
        </div>
    );
};

export default CompanyBalanceSheet;
