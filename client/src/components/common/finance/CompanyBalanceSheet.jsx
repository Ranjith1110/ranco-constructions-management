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
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const CATEGORIES = [['', 'All categories'], ['client_receipt', 'Client receipts'], ['change_order_receipt', 'Change order receipts'], ['vendor', 'Vendor payments'], ['labour', 'Labour payments'], ['subcontractor', 'Subcontractor payments'], ['equipment', 'Equipment expenses'], ['site_expense', 'Direct site expenses'], ['staff_payroll', 'Staff salaries'], ['staff_advance', 'Staff advances'], ['other_expense', 'Other expenses'], ['reversal', 'Reversals']];

const Line = ({ label, value, strong }) => {
    useLanguage();
    return (
    <div className={`flex items-baseline justify-between gap-3 py-1.5 text-[13px] ${strong ? 'border-t border-(--cms-line) font-bold text-(--cms-ink)' : 'text-(--cms-ink-2)'}`}><span>{tv(label)}</span><Money value={value} /></div>
);
};

const CompanyBalanceSheet = ({ projects, notify }) => {
    useLanguage();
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
                    <FilterSelect ariaLabel={tr('common:more.tf6f4da8d')} value={project} onChange={reset(setProject)} options={[{ value: '', label: tr('common:shared.allProjects') }, ...projects.map((p) => ({ value: String(p.id), label: p.name }))]} />
                </div>
                <div className="flex items-center gap-2 print:hidden">
                    <button type="button" className={pill} onClick={() => window.print()}><FiPrinter size={12} /> {tr('common:shared.print')}</button>
                    <button type="button" className={pill} disabled={!data} onClick={() => download('pdf')}><FiDownload size={12} /> {tr('common:shared.exportPdf')}</button>
                    <button type="button" className={pill} disabled={!data} onClick={() => download('xlsx')}><FiDownload size={12} /> {tr('common:shared.exportExcel')}</button>
                </div>
            </div>
            {invalid && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{tr('finance:CompanyBalanceSheet.theEndDateCannotBe')}</p>}
            {custom && !ready && <p className="text-[13px] text-(--cms-muted)">{tr('finance:CompanyBalanceSheet.chooseAStartOrEnd')}</p>}
            {loading && !data && ready && <p className="text-[13px] text-(--cms-muted)" role="status">{tr('finance:CompanyBalanceSheet.loadingBalanceSheet')}</p>}

            {data && (
                <>
                    <p className="text-xs text-(--cms-muted)">{tr('finance:CompanyBalanceSheet.showingContractAndInvoiceFigures', { report_type: data.report_type, period: periodNote(data.period), timezone: data.timezone })}</p>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <StatCard label={tr('finance:CompanyBalanceSheet.totalContractValue')} value={<Money value={c.total_contract_value} />} note={tr('finance:CompanyBalanceSheet.revised', { value: c.revised_contract_value.toLocaleString('en-IN') })} tone="text-(--cms-accent-text)" />
                        <StatCard label={tr('finance:CompanyBalanceSheet.clientPaymentsReceived')} value={<Money value={c.client_payments_received} />} note={tr('finance:CompanyBalanceSheet.allTimeSelectedProjects')} tone="text-(--cms-success)" />
                        <StatCard label={tr('finance:CompanyBalanceSheet.totalOutgoingPeriod')} value={<Money value={c.total_outgoing} />} note={tr('finance:CompanyBalanceSheet.netOfReversals')} tone="text-(--cms-danger)" />
                        <StatCard label={tr('finance:CompanyBalanceSheet.netCashPeriod')} value={<Money value={c.net_cash} />} note={tr('finance:CompanyBalanceSheet.closingLedgerBalance', { value: l.closing_balance.toLocaleString('en-IN') })} />
                        <StatCard label={tr('finance:CompanyBalanceSheet.outstandingInvoices')} value={<Money value={c.outstanding_invoices} />} note={tr('finance:CompanyBalanceSheet.issuedUnpaidBalance')} />
                        <StatCard label={tr('finance:CompanyBalanceSheet.outstandingVendorObligations')} value={<Money value={c.outstanding_vendor_obligations} />} note={tr('finance:CompanyBalanceSheet.issuedPosLessPayments')} />
                        <StatCard label={tr('finance:CompanyBalanceSheet.labourEarnedUnpaid')} value={<Money value={data.commitments.labour_earned_unpaid} />} note={tr('finance:CompanyBalanceSheet.commitmentNotCash')} />
                        <StatCard label={tr('finance:CompanyBalanceSheet.subcontractOutstanding')} value={<Money value={data.commitments.subcontractor_outstanding} />} note={tr('finance:CompanyBalanceSheet.commitmentNotCash')} />
                    </div>

                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                        <div className="cms-panel p-4">
                            <h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">{tr('finance:CompanyBalanceSheet.openingToClosing')}</h3>
                            <Line label={tr('common:shared.openingBalance')} value={l.opening_balance} />
                            <Line label={tr('finance:CompanyBalanceSheet.creditsMoneyIn')} value={l.total_credits} />
                            <Line label={tr('finance:CompanyBalanceSheet.debitsMoneyOut')} value={-l.total_debits} />
                            <Line label={tr('finance:CompanyBalanceSheet.closingBalance')} value={l.closing_balance} strong />
                            <p className="mt-2 text-[11px] text-(--cms-muted)">{tr('finance:CompanyBalanceSheet.notABankBalanceNo')}</p>
                        </div>
                        <div className="cms-panel p-4">
                            <h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">{tr('finance:CompanyBalanceSheet.moneyOutByCategory')}</h3>
                            {data.breakdown.out.length === 0 ? <p className="text-[13px] text-(--cms-muted)">{tr('finance:CompanyBalanceSheet.noPaymentsInThisPeriod')}</p> : data.breakdown.out.map((r) => <Line key={r.key} label={r.label} value={r.amount} />)}
                        </div>
                        <div className="cms-panel p-4">
                            <h3 className="mb-2 text-xs font-semibold text-(--cms-muted)">{tr('finance:CompanyBalanceSheet.moneyInByCategory')}</h3>
                            {data.breakdown.in.length === 0 ? <p className="text-[13px] text-(--cms-muted)">{tr('finance:CompanyBalanceSheet.noReceiptsInThisPeriod')}</p> : data.breakdown.in.map((r) => <Line key={r.key} label={r.label} value={r.amount} />)}
                        </div>
                    </div>

                    <section className="cms-panel overflow-hidden" aria-labelledby="ledger-title">
                        <div className="flex flex-wrap items-end justify-between gap-2 p-4">
                            <h2 id="ledger-title" className="text-sm font-bold text-(--cms-ink)">{tr('finance:CompanyBalanceSheet.companyLedger')}</h2>
                            <div className="flex flex-wrap gap-2 print:hidden">
                                <input type="search" aria-label={tr('finance:CompanyBalanceSheet.searchLedger')} placeholder={tr('finance:CompanyBalanceSheet.searchVoucherReferenceParty')} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="cms-field-control h-9 w-56 text-[13px]" />
                                <FilterSelect ariaLabel={tr('common:more.ta3c686e7')} value={category} onChange={reset(setCategory)} options={CATEGORIES.map(([value, label]) => ({ value, label }))} />
                                <FilterSelect ariaLabel={tr('common:more.tfd8e45ba')} value={direction} onChange={reset(setDirection)} options={[{ value: '', label: tr('finance:CompanyBalanceSheet.creditsAndDebits') }, { value: 'CREDIT', label: tr('finance:CompanyBalanceSheet.creditsOnly') }, { value: 'DEBIT', label: tr('finance:CompanyBalanceSheet.debitsOnly') }]} />
                            </div>
                        </div>
                        {l.rows.length === 0 ? (
                            <EmptyPanel title={tr('common:shared.noTransactions')}>{tr('finance:CompanyBalanceSheet.noLedgerEntriesMatchThese')}</EmptyPanel>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[980px] border-collapse">
                                    <caption className="sr-only">{tr('finance:CompanyBalanceSheet.companyCashLedger')}</caption>
                                    <thead><tr className="border-b border-(--cms-line)"><Th>{tr('common:shared.date')}</Th><Th>{tr('common:shared.voucher')}</Th><Th>{tr('common:shared.project')}</Th><Th>{tr('common:shared.source')}</Th><Th>{tr('common:shared.description')}</Th><Th right>{tr('finance:CompanyBalanceSheet.credit')}</Th><Th right>{tr('finance:CompanyBalanceSheet.debit')}</Th><Th right>{tr('finance:CompanyBalanceSheet.runningBalance')}</Th><Th>{tr('finance:CompanyBalanceSheet.recordedBy')}</Th></tr></thead>
                                    <tbody>
                                        {l.rows.map((r) => (
                                            <tr key={r.key} className="border-b border-(--cms-line)">
                                                <td className={`${td} whitespace-nowrap`}>{formatDate(r.date)}</td>
                                                <td className={`${td} whitespace-nowrap`}>{r.voucher_no}{r.reference && <span className="block text-xs text-(--cms-muted)">{tr('finance:CompanyBalanceSheet.ref', { reference: r.reference })}</span>}</td>
                                                <td className={td}>{r.project_id ? <Link className="text-(--cms-accent-text) hover:underline" to={rolePath(`/projects/${r.project_id}/finance`)}>{r.project_name}</Link> : r.project_name}</td>
                                                <td className={td}>{tv(r.source)}</td>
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
