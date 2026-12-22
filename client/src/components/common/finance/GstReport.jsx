import { useState } from 'react';
import { FiDownload, FiPrinter } from 'react-icons/fi';
import { useDebounced } from '../leads/leadHooks';
import { businessDate } from '../leads/leadFormat';
import { formatDate } from '../projects/projectFormat';
import { saveBlob } from '../projects/projectDownload';
import { messageOf, useResource } from '../projects/projectHooks';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect, StatCard } from '../projects/projectUi';
import { companyFinanceApi } from './companyFinanceApi';
import { Money, Pager, Th } from './financeShared';
import { pill, td } from './financeConstants';

const TYPES = [['', 'All transaction types'], ['sales', 'Sales'], ['purchases', 'Purchases'], ['expenses', 'Expenses']];
const TAX = [['', 'GST and Non-GST'], ['gst', 'GST only'], ['non_gst', 'Non-GST only']];

const GstReport = ({ projects, notify }) => {
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [project, setProject] = useState('');
    const [type, setType] = useState('');
    const [taxability, setTaxability] = useState('');
    const [rate, setRate] = useState('');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const text = useDebounced(search, 300);
    const invalid = from && to && to < from;
    const filters = { from, to, project_id: project, type, taxability, rate, search: text };
    const { data, error, loading, reload } = useResource((signal) => (invalid ? null : companyFinanceApi.gst({ ...filters, page, limit: 25 }, signal)), [from, to, project, type, taxability, rate, text, page]);
    const reset = (fn) => (value) => { fn(value); setPage(1); };
    const download = async (kind) => {
        try { saveBlob(await companyFinanceApi.gstExport(kind, filters), `gst-report.${kind}`); } catch (e) { notify(messageOf(e), 'error'); }
    };
    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    const k = data?.kpis;

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-(--cms-line) pb-4">
                <div className="flex flex-wrap items-end gap-2">
                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">From<input type="date" aria-label="From date" value={from} max={to || businessDate()} onChange={(e) => reset(setFrom)(e.target.value)} className="cms-field-control h-9 text-[13px]" /></label>
                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">To<input type="date" aria-label="To date" value={to} min={from || undefined} onChange={(e) => reset(setTo)(e.target.value)} className="cms-field-control h-9 text-[13px]" /></label>
                    <FilterSelect ariaLabel="Project" value={project} onChange={reset(setProject)} options={[{ value: '', label: 'All projects' }, ...projects.map((p) => ({ value: String(p.id), label: p.name }))]} />
                    <FilterSelect ariaLabel="Transaction type" value={type} onChange={reset(setType)} options={TYPES.map(([value, label]) => ({ value, label }))} />
                    <FilterSelect ariaLabel="GST or Non-GST" value={taxability} onChange={reset(setTaxability)} options={TAX.map(([value, label]) => ({ value, label }))} />
                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">GST rate %<input type="number" min="0" max="100" step="0.01" aria-label="GST rate" value={rate} onChange={(e) => reset(setRate)(e.target.value)} className="cms-field-control h-9 w-24 text-[13px]" /></label>
                </div>
                <div className="flex items-center gap-2 print:hidden">
                    <button type="button" className={pill} onClick={() => window.print()}><FiPrinter size={12} /> Print</button>
                    <button type="button" className={pill} disabled={!data} onClick={() => download('pdf')}><FiDownload size={12} /> Export PDF</button>
                    <button type="button" className={pill} disabled={!data} onClick={() => download('xlsx')}><FiDownload size={12} /> Export Excel</button>
                </div>
            </div>
            {invalid && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">The end date cannot be before the start date.</p>}
            {loading && !data && <p className="text-[13px] text-(--cms-muted)" role="status">Loading GST report…</p>}

            {data && (
                <>
                    <div className="rounded-md border border-(--cms-warning-line) bg-(--cms-warning-bg) p-3 text-xs text-(--cms-ink-2)" role="note">
                        <p className="font-semibold">Internal reconciliation, not a GST return.</p>
                        <ul className="mt-1 list-disc ps-5">{data.limitations.map((t) => <li key={t}>{t}</li>)}</ul>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                        <StatCard label="GST Sales (taxable)" value={<Money value={k.gst_sales_taxable} />} note="Issued GST invoices" tone="text-(--cms-accent-text)" />
                        <StatCard label="Output GST" value={<Money value={k.output_gst} />} note="Recorded on invoices" />
                        <StatCard label="Recorded Input GST" value={<Money value={k.recorded_input_gst} />} note="POs and expenses; eligibility not assessed" />
                        <StatCard label="Net GST estimate" value={<Money value={k.net_gst_estimate} />} note="Provisional, not tax payable" tone="text-(--cms-success)" />
                        <StatCard label="Non-GST total" value={<Money value={k.non_gst_total} />} note="Documents without GST" />
                    </div>

                    <section className="cms-panel overflow-hidden" aria-labelledby="gst-sum">
                        <h2 id="gst-sum" className="p-4 pb-2 text-sm font-bold text-(--cms-ink)">GST vs Non-GST by source</h2>
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[620px] border-collapse">
                                <thead><tr className="border-b border-(--cms-line)"><Th>Source</Th><Th right>Documents</Th><Th right>Taxable</Th><Th right>GST</Th><Th right>Total (GST docs)</Th><Th right>Non-GST</Th></tr></thead>
                                <tbody>{data.summary.map((s) => (
                                    <tr key={s.type} className="border-b border-(--cms-line)"><td className={td}>{s.label}</td><td className={`${td} text-end`}>{s.count}</td><td className={`${td} text-end`}><Money value={s.taxable} /></td><td className={`${td} text-end`}><Money value={s.gst} /></td><td className={`${td} text-end`}><Money value={s.total} /></td><td className={`${td} text-end`}><Money value={s.non_gst} /></td></tr>
                                ))}</tbody>
                            </table>
                        </div>
                    </section>

                    <section className="cms-panel overflow-hidden" aria-labelledby="gst-rate">
                        <h2 id="gst-rate" className="p-4 pb-2 text-sm font-bold text-(--cms-ink)">GST by rate</h2>
                        {data.by_rate.length === 0 ? <EmptyPanel title="No GST documents">No GST-bearing documents match these filters.</EmptyPanel> : (
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[640px] border-collapse">
                                    <thead><tr className="border-b border-(--cms-line)"><Th>Rate</Th><Th>Source</Th><Th right>Documents</Th><Th right>Taxable</Th><Th right>GST</Th><Th right>CGST</Th><Th right>SGST</Th><Th right>IGST</Th></tr></thead>
                                    <tbody>{data.by_rate.map((r) => (
                                        <tr key={`${r.type}-${r.rate}`} className="border-b border-(--cms-line)"><td className={td}>{r.rate}%</td><td className={td}>{r.type}</td><td className={`${td} text-end`}>{r.count}</td><td className={`${td} text-end`}><Money value={r.taxable} /></td><td className={`${td} text-end`}><Money value={r.gst} /></td><td className={`${td} text-end`}><Money value={r.cgst} /></td><td className={`${td} text-end`}><Money value={r.sgst} /></td><td className={`${td} text-end`}><Money value={r.igst} /></td></tr>
                                    ))}</tbody>
                                </table>
                            </div>
                        )}
                    </section>

                    <section className="cms-panel overflow-hidden" aria-labelledby="gst-tx">
                        <div className="flex flex-wrap items-end justify-between gap-2 p-4">
                            <h2 id="gst-tx" className="text-sm font-bold text-(--cms-ink)">Transactions</h2>
                            <input type="search" aria-label="Search GST transactions" placeholder="Search reference, party, project…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="cms-field-control h-9 w-64 text-[13px] print:hidden" />
                        </div>
                        {data.transactions.length === 0 ? <EmptyPanel title="No transactions">No documents match these filters.</EmptyPanel> : (
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[920px] border-collapse">
                                    <thead><tr className="border-b border-(--cms-line)"><Th>Date</Th><Th>Type</Th><Th>Reference</Th><Th>Customer / vendor</Th><Th>Project</Th><Th right>Taxable</Th><Th right>Rate</Th><Th right>GST</Th><Th right>Total</Th><Th>Status</Th></tr></thead>
                                    <tbody>{data.transactions.map((r) => (
                                        <tr key={`${r.type}-${r.doc_id}-${r.rate}`} className={`border-b border-(--cms-line) ${r.counted ? '' : 'opacity-60'}`}>
                                            <td className={`${td} whitespace-nowrap`}>{formatDate(r.date)}</td><td className={td}>{r.type_label}</td><td className={td}>{r.reference}</td><td className={td}>{r.party}</td><td className={td}>{r.project_name}</td>
                                            <td className={`${td} text-end`}><Money value={r.taxable} /></td><td className={`${td} text-end`}>{r.is_gst ? `${r.rate}%` : 'Non-GST'}</td><td className={`${td} text-end`}><Money value={r.gst} /></td><td className={`${td} text-end`}><Money value={r.total} /></td>
                                            <td className={td}><Badge tone={r.counted ? 'success' : 'neutral'}>{r.status}</Badge></td>
                                        </tr>
                                    ))}</tbody>
                                </table>
                            </div>
                        )}
                        <Pager page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
                    </section>
                </>
            )}
        </div>
    );
};

export default GstReport;
