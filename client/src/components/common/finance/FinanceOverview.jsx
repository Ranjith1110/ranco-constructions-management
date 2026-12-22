import { useState } from 'react';
import Chart from 'react-apexcharts';
import { FiFileText } from 'react-icons/fi';
import { Link } from 'react-router-dom';
import { baseChartOptions, getChartTokens } from '../chartTheme';
import { useRolePath } from '../roleContext';
import { useTheme } from '../themeContext';
import { formatDate, formatINR, formatINRCompact } from '../projects/projectFormat';
import { useResource } from '../projects/projectHooks';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect, StatCard } from '../projects/projectUi';
import { companyFinanceApi } from './companyFinanceApi';
import { Money, Th } from './financeShared';
import { td } from './financeConstants';

const GRAINS = [['month', 'Monthly'], ['quarter', 'Quarterly'], ['year', 'Yearly']];
const PERIODS = { month: [3, 6, 12, 24], quarter: [2, 4, 8], year: [1, 3, 5] };

const FinanceOverview = ({ projects }) => {
    const { isDarkMode } = useTheme();
    const rolePath = useRolePath();
    const [project, setProject] = useState('');
    const [grain, setGrain] = useState('month');
    const [periods, setPeriods] = useState('6');
    const { data, error, loading, reload } = useResource(
        (signal) => companyFinanceApi.overview({ project_id: project, granularity: grain, periods }, signal),
        [project, grain, periods],
    );
    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    if (!data) return <p className="text-[13px] text-(--cms-muted)" role="status">{loading ? 'Loading finance overview…' : ''}</p>;
    const c = data.cards;
    const t = data.trend;
    const tokens = getChartTokens(isDarkMode);
    const base = baseChartOptions(isDarkMode);
    const hasData = t.series.some((r) => r.income || r.expenses);
    const options = {
        ...base,
        chart: { ...base.chart, type: 'bar', stacked: false },
        colors: [tokens.positive, tokens.negative],
        plotOptions: { bar: { columnWidth: '55%', borderRadius: 2 } },
        dataLabels: { enabled: false },
        xaxis: { ...base.xaxis, categories: t.series.map((r) => r.label) },
        yaxis: { labels: { formatter: (v) => formatINRCompact(v), style: { colors: tokens.text } } },
        legend: { position: 'top', horizontalAlign: 'left' },
        tooltip: { shared: true, intersect: false, y: { formatter: (v) => formatINR(v) } },
        stroke: { show: true, width: 2, colors: ['transparent'] },
    };
    const series = [{ name: 'Income', data: t.series.map((r) => r.income) }, { name: 'Expenses', data: t.series.map((r) => r.expenses) }];
    const payroll = data.payroll;

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-2">
                <FilterSelect ariaLabel="Project" value={project} onChange={setProject} options={[{ value: '', label: 'All projects' }, ...projects.map((p) => ({ value: String(p.id), label: p.name }))]} />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard label="Income to date" value={<Money value={c.income_to_date} />} note="Money actually received" tone="text-(--cms-success)" />
                <StatCard label="Cost to date" value={<Money value={c.cost_to_date} />} note="Money actually paid out" tone="text-(--cms-danger)" />
                <StatCard label="Net cash" value={<Money value={c.net_cash} />} note="Income minus payments. Not accounting profit." />
                <StatCard label="Outstanding invoices" value={<Money value={c.outstanding_invoices} />} note={`${c.outstanding_invoice_count} unpaid · ${formatINR(c.overdue_amount)} overdue`} tone="text-(--cms-accent-text)" />
            </div>
            <p className="text-xs text-(--cms-muted)">{data.definitions.net_cash} {data.definitions.outstanding_invoices}</p>

            <section className="cms-panel p-4" aria-labelledby="trend-title">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 id="trend-title" className="text-sm font-bold text-(--cms-ink)">Income vs Expenses</h2>
                    <div className="flex gap-2">
                        <FilterSelect ariaLabel="Chart grouping" value={grain} onChange={(g) => { setGrain(g); setPeriods(String(PERIODS[g][1])); }} options={GRAINS.map(([value, label]) => ({ value, label }))} />
                        <FilterSelect ariaLabel="Number of periods" value={periods} onChange={setPeriods} options={PERIODS[grain].map((n) => ({ value: String(n), label: `Last ${n} ${grain}${n > 1 ? 's' : ''}` }))} />
                    </div>
                </div>
                {hasData ? (
                    <Chart options={options} series={series} type="bar" height={260} width="100%" />
                ) : (
                    <p className="py-10 text-center text-[13px] text-(--cms-muted)">No income or expenses were recorded in this period.</p>
                )}
                <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[420px] border-collapse">
                        <caption className="sr-only">Income, expenses and net cash by period</caption>
                        <thead><tr className="border-b border-(--cms-line)"><Th>Period</Th><Th right>Income</Th><Th right>Expenses</Th><Th right>Net cash</Th></tr></thead>
                        <tbody>
                            {t.series.map((r) => (
                                <tr key={r.key} className="border-b border-(--cms-line)">
                                    <td className={td}>{r.label}</td>
                                    <td className={`${td} text-end`}><Money value={r.income} /></td>
                                    <td className={`${td} text-end`}><Money value={r.expenses} /></td>
                                    <td className={`${td} text-end`}><Money value={r.net_cash} /></td>
                                </tr>
                            ))}
                        </tbody>
                        <tfoot><tr className="font-bold text-(--cms-ink)"><td className={td}>Total</td><td className={`${td} text-end`}><Money value={t.totals.income} /></td><td className={`${td} text-end`}><Money value={t.totals.expenses} /></td><td className={`${td} text-end`}><Money value={t.totals.net_cash} /></td></tr></tfoot>
                    </table>
                </div>
            </section>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <section className="cms-panel overflow-hidden lg:col-span-2" aria-labelledby="overdue-title">
                    <div className="flex items-center justify-between gap-2 px-4 pt-4">
                        <h2 id="overdue-title" className="flex items-center gap-2 text-sm font-bold text-(--cms-ink)"><FiFileText size={14} /> Overdue invoices</h2>
                        <span className="text-xs text-(--cms-muted)">{c.overdue_count} overdue · {formatINR(c.overdue_amount)}</span>
                    </div>
                    {data.overdue_invoices.length === 0 ? (
                        <EmptyPanel title="No overdue invoices">Every issued invoice with a balance is within its due date.</EmptyPanel>
                    ) : (
                        <div className="overflow-x-auto p-2">
                            <table className="w-full min-w-[640px] border-collapse">
                                <thead><tr className="border-b border-(--cms-line)"><Th>Invoice</Th><Th>Client / project</Th><Th>Due</Th><Th right>Amount</Th><Th right>Outstanding</Th><Th right>Days</Th><Th>Status</Th></tr></thead>
                                <tbody>
                                    {data.overdue_invoices.map((r) => (
                                        <tr key={r.id} className="border-b border-(--cms-line)">
                                            <td className={td}><Link className="font-semibold text-(--cms-accent-text) hover:underline" to={rolePath(`/projects/${r.project_id}/finance`)}>{r.invoice_no}</Link></td>
                                            <td className={td}>{r.client_name}<span className="block text-xs text-(--cms-muted)">{r.project_name}</span></td>
                                            <td className={td}>{formatDate(r.due_date)}<span className="block text-xs text-(--cms-muted)">Issued {formatDate(r.invoice_date)}</span></td>
                                            <td className={`${td} text-end`}><Money value={r.gross_amount} /></td>
                                            <td className={`${td} text-end font-semibold`}><Money value={r.outstanding_amount} /></td>
                                            <td className={`${td} text-end`}>{r.days_overdue}</td>
                                            <td className={td}><Badge tone="danger">{r.status}</Badge></td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </section>

                <section className="cms-panel p-4" aria-labelledby="payroll-title">
                    <h2 id="payroll-title" className="text-sm font-bold text-(--cms-ink)">Payroll status</h2>
                    {!payroll.visible ? (
                        <p className="mt-3 text-[13px] text-(--cms-muted)">{payroll.reason}</p>
                    ) : !payroll.run ? (
                        <div className="mt-3 text-[13px] text-(--cms-muted)">
                            <p>No payroll run exists for {payroll.month.slice(0, 7)}.</p>
                            <p className="mt-1">{payroll.eligible_staff} staff have a salary on record.</p>
                            <Link className="mt-3 inline-block font-semibold text-(--cms-accent-text) hover:underline" to={rolePath('/finance/payroll')}>Open Payroll →</Link>
                        </div>
                    ) : (
                        <dl className="mt-3 grid grid-cols-2 gap-2 text-[13px]">
                            <dt className="text-(--cms-muted)">Month</dt><dd className="text-end">{payroll.month.slice(0, 7)}</dd>
                            <dt className="text-(--cms-muted)">Status</dt><dd className="text-end"><Badge tone="info">{payroll.run.status.replace('_', ' ')}</Badge></dd>
                            <dt className="text-(--cms-muted)">Staff</dt><dd className="text-end">{payroll.run.staff_count}</dd>
                            <dt className="text-(--cms-muted)">Total payroll</dt><dd className="text-end"><Money value={payroll.run.total_payroll} /></dd>
                            <dt className="text-(--cms-muted)">Paid</dt><dd className="text-end"><Money value={payroll.run.paid} /></dd>
                            <dt className="text-(--cms-muted)">Outstanding</dt><dd className="text-end"><Money value={payroll.run.outstanding} /></dd>
                        </dl>
                    )}
                </section>
            </div>
            {error && <p role="alert" className="text-[13px] text-(--cms-danger)">{error}</p>}
        </div>
    );
};

export default FinanceOverview;
