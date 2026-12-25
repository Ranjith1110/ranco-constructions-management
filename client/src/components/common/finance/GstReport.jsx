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
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const TYPES = [['', 'All transaction types'], ['sales', 'Sales'], ['purchases', 'Purchases'], ['expenses', 'Expenses']];
const TAX = [['', 'GST and Non-GST'], ['gst', 'GST only'], ['non_gst', 'Non-GST only']];

const GstReport = ({ projects, notify }) => {
    useLanguage();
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
                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">{tr('common:shared.from')}<input type="date" aria-label={tr('common:shared.fromDate')} value={from} max={to || businessDate()} onChange={(e) => reset(setFrom)(e.target.value)} className="cms-field-control h-9 text-[13px]" /></label>
                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">{tr('common:shared.to')}<input type="date" aria-label={tr('common:shared.toDate')} value={to} min={from || undefined} onChange={(e) => reset(setTo)(e.target.value)} className="cms-field-control h-9 text-[13px]" /></label>
                    <FilterSelect ariaLabel={tr('common:more.tf6f4da8d')} value={project} onChange={reset(setProject)} options={[{ value: '', label: tr('common:shared.allProjects') }, ...projects.map((p) => ({ value: String(p.id), label: p.name }))]} />
                    <FilterSelect ariaLabel={tr('common:more.t575da719')} value={type} onChange={reset(setType)} options={TYPES.map(([value, label]) => ({ value, label }))} />
                    <FilterSelect ariaLabel={tr('common:more.tf8b3f48e')} value={taxability} onChange={reset(setTaxability)} options={TAX.map(([value, label]) => ({ value, label }))} />
                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">{tr('finance:GstReport.gstRate')}<input type="number" min="0" max="100" step="0.01" aria-label={tr('finance:GstReport.gstRate2')} value={rate} onChange={(e) => reset(setRate)(e.target.value)} className="cms-field-control h-9 w-24 text-[13px]" /></label>
                </div>
                <div className="flex items-center gap-2 print:hidden">
                    <button type="button" className={pill} onClick={() => window.print()}><FiPrinter size={12} /> {tr('common:shared.print')}</button>
                    <button type="button" className={pill} disabled={!data} onClick={() => download('pdf')}><FiDownload size={12} /> {tr('common:shared.exportPdf')}</button>
                    <button type="button" className={pill} disabled={!data} onClick={() => download('xlsx')}><FiDownload size={12} /> {tr('common:shared.exportExcel')}</button>
                </div>
            </div>
            {invalid && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{tr('finance:GstReport.theEndDateCannotBe')}</p>}
            {loading && !data && <p className="text-[13px] text-(--cms-muted)" role="status">{tr('finance:GstReport.loadingGstReport')}</p>}

            {data && (
                <>
                    <div className="rounded-md border border-(--cms-warning-line) bg-(--cms-warning-bg) p-3 text-xs text-(--cms-ink-2)" role="note">
                        <p className="font-semibold">{tr('finance:GstReport.internalReconciliationNotAGst')}</p>
                        <ul className="mt-1 list-disc ps-5">{data.limitations.map((t) => <li key={t}>{t}</li>)}</ul>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                        <StatCard label={tr('finance:GstReport.gstSalesTaxable')} value={<Money value={k.gst_sales_taxable} />} note={tr('finance:GstReport.issuedGstInvoices')} tone="text-(--cms-accent-text)" />
                        <StatCard label={tr('finance:GstReport.outputGst')} value={<Money value={k.output_gst} />} note={tr('finance:GstReport.recordedOnInvoices')} />
                        <StatCard label={tr('finance:GstReport.recordedInputGst')} value={<Money value={k.recorded_input_gst} />} note={tr('finance:GstReport.posAndExpensesEligibilityNot')} />
                        <StatCard label={tr('finance:GstReport.netGstEstimate')} value={<Money value={k.net_gst_estimate} />} note={tr('finance:GstReport.provisionalNotTaxPayable')} tone="text-(--cms-success)" />
                        <StatCard label={tr('finance:GstReport.nonGstTotal')} value={<Money value={k.non_gst_total} />} note={tr('finance:GstReport.documentsWithoutGst')} />
                    </div>

                    <section className="cms-panel overflow-hidden" aria-labelledby="gst-sum">
                        <h2 id="gst-sum" className="p-4 pb-2 text-sm font-bold text-(--cms-ink)">{tr('finance:GstReport.gstVsNonGstBy')}</h2>
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[620px] border-collapse">
                                <thead><tr className="border-b border-(--cms-line)"><Th>{tr('common:shared.source')}</Th><Th right>{tr('finance:GstReport.documents')}</Th><Th right>{tr('finance:GstReport.taxable')}</Th><Th right>GST</Th><Th right>{tr('finance:GstReport.totalGstDocs')}</Th><Th right>{tr('finance:GstReport.nonGst')}</Th></tr></thead>
                                <tbody>{data.summary.map((s) => (
                                    <tr key={s.type} className="border-b border-(--cms-line)"><td className={td}>{tv(s.label)}</td><td className={`${td} text-end`}>{s.count}</td><td className={`${td} text-end`}><Money value={s.taxable} /></td><td className={`${td} text-end`}><Money value={s.gst} /></td><td className={`${td} text-end`}><Money value={s.total} /></td><td className={`${td} text-end`}><Money value={s.non_gst} /></td></tr>
                                ))}</tbody>
                            </table>
                        </div>
                    </section>

                    <section className="cms-panel overflow-hidden" aria-labelledby="gst-rate">
                        <h2 id="gst-rate" className="p-4 pb-2 text-sm font-bold text-(--cms-ink)">{tr('finance:GstReport.gstByRate')}</h2>
                        {data.by_rate.length === 0 ? <EmptyPanel title={tr('finance:GstReport.noGstDocuments')}>{tr('finance:GstReport.noGstBearingDocumentsMatch')}</EmptyPanel> : (
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[640px] border-collapse">
                                    <thead><tr className="border-b border-(--cms-line)"><Th>{tr('common:shared.rate')}</Th><Th>{tr('common:shared.source')}</Th><Th right>{tr('finance:GstReport.documents')}</Th><Th right>{tr('finance:GstReport.taxable')}</Th><Th right>GST</Th><Th right>CGST</Th><Th right>SGST</Th><Th right>IGST</Th></tr></thead>
                                    <tbody>{data.by_rate.map((r) => (
                                        <tr key={`${r.type}-${r.rate}`} className="border-b border-(--cms-line)"><td className={td}>{r.rate}%</td><td className={td}>{r.type}</td><td className={`${td} text-end`}>{r.count}</td><td className={`${td} text-end`}><Money value={r.taxable} /></td><td className={`${td} text-end`}><Money value={r.gst} /></td><td className={`${td} text-end`}><Money value={r.cgst} /></td><td className={`${td} text-end`}><Money value={r.sgst} /></td><td className={`${td} text-end`}><Money value={r.igst} /></td></tr>
                                    ))}</tbody>
                                </table>
                            </div>
                        )}
                    </section>

                    <section className="cms-panel overflow-hidden" aria-labelledby="gst-tx">
                        <div className="flex flex-wrap items-end justify-between gap-2 p-4">
                            <h2 id="gst-tx" className="text-sm font-bold text-(--cms-ink)">{tr('finance:GstReport.transactions')}</h2>
                            <input type="search" aria-label={tr('finance:GstReport.searchGstTransactions')} placeholder={tr('finance:GstReport.searchReferencePartyProject')} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="cms-field-control h-9 w-64 text-[13px] print:hidden" />
                        </div>
                        {data.transactions.length === 0 ? <EmptyPanel title={tr('common:shared.noTransactions')}>{tr('finance:GstReport.noDocumentsMatchTheseFilters')}</EmptyPanel> : (
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[920px] border-collapse">
                                    <thead><tr className="border-b border-(--cms-line)"><Th>{tr('common:shared.date')}</Th><Th>{tr('common:shared.type')}</Th><Th>{tr('common:shared.reference')}</Th><Th>{tr('finance:GstReport.customerVendor')}</Th><Th>{tr('common:shared.project')}</Th><Th right>{tr('finance:GstReport.taxable')}</Th><Th right>{tr('common:shared.rate')}</Th><Th right>GST</Th><Th right>{tr('common:shared.total')}</Th><Th>{tr('common:shared.status')}</Th></tr></thead>
                                    <tbody>{data.transactions.map((r) => (
                                        <tr key={`${r.type}-${r.doc_id}-${r.rate}`} className={`border-b border-(--cms-line) ${r.counted ? '' : 'opacity-60'}`}>
                                            <td className={`${td} whitespace-nowrap`}>{formatDate(r.date)}</td><td className={td}>{r.type_label}</td><td className={td}>{r.reference}</td><td className={td}>{r.party}</td><td className={td}>{r.project_name}</td>
                                            <td className={`${td} text-end`}><Money value={r.taxable} /></td><td className={`${td} text-end`}>{r.is_gst ? `${r.rate}%` : tr('finance:GstReport.nonGst')}</td><td className={`${td} text-end`}><Money value={r.gst} /></td><td className={`${td} text-end`}><Money value={r.total} /></td>
                                            <td className={td}><Badge tone={r.counted ? 'success' : 'neutral'}>{tv(r.status)}</Badge></td>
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
