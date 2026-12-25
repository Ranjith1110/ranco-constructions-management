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
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const GRAINS = [['month', 'Monthly'], ['quarter', 'Quarterly'], ['year', 'Yearly']];
const PERIODS = { month: [3, 6, 12, 24], quarter: [2, 4, 8], year: [1, 3, 5] };

const FinanceOverview = ({ projects }) => {
    useLanguage();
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
    if (!data) return <p className="text-[13px] text-(--cms-muted)" role="status">{loading ? tr('finance:FinanceOverview.loadingFinanceOverview') : ''}</p>;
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
                <FilterSelect ariaLabel={tr('common:more.tf6f4da8d')} value={project} onChange={setProject} options={[{ value: '', label: tr('common:shared.allProjects') }, ...projects.map((p) => ({ value: String(p.id), label: p.name }))]} />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard label={tr('finance:FinanceOverview.incomeToDate')} value={<Money value={c.income_to_date} />} note={tr('finance:FinanceOverview.moneyActuallyReceived')} tone="text-(--cms-success)" />
                <StatCard label={tr('finance:FinanceOverview.costToDate')} value={<Money value={c.cost_to_date} />} note={tr('finance:FinanceOverview.moneyActuallyPaidOut')} tone="text-(--cms-danger)" />
                <StatCard label={tr('finance:FinanceOverview.netCash')} value={<Money value={c.net_cash} />} note={tr('finance:FinanceOverview.incomeMinusPaymentsNotAccounting')} />
                <StatCard label={tr('finance:FinanceOverview.outstandingInvoices')} value={<Money value={c.outstanding_invoices} />} note={tr('finance:FinanceOverview.unpaidOverdue', { outstanding_invoice_count: c.outstanding_invoice_count, overdue_amount: formatINR(c.overdue_amount) })} tone="text-(--cms-accent-text)" />
            </div>
            <p className="text-xs text-(--cms-muted)">{data.definitions.net_cash} {data.definitions.outstanding_invoices}</p>

            <section className="cms-panel p-4" aria-labelledby="trend-title">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 id="trend-title" className="text-sm font-bold text-(--cms-ink)">{tr('finance:FinanceOverview.incomeVsExpenses')}</h2>
                    <div className="flex gap-2">
                        <FilterSelect ariaLabel={tr('finance:msg.chartGrouping')} value={grain} onChange={(g) => { setGrain(g); setPeriods(String(PERIODS[g][1])); }} options={GRAINS.map(([value, label]) => ({ value, label }))} />
                        <FilterSelect ariaLabel={tr('finance:msg.periodCount')} value={periods} onChange={setPeriods} options={PERIODS[grain].map((n) => ({ value: String(n), label: tr(`finance:msg.last_${grain}`, { count: n }) }))} />
                    </div>
                </div>
                {hasData ? (
                    <Chart options={options} series={series} type="bar" height={260} width="100%" />
                ) : (
                    <p className="py-10 text-center text-[13px] text-(--cms-muted)">{tr('finance:FinanceOverview.noIncomeOrExpensesWere')}</p>
                )}
                <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[420px] border-collapse">
                        <caption className="sr-only">{tr('finance:FinanceOverview.incomeExpensesAndNetCash')}</caption>
                        <thead><tr className="border-b border-(--cms-line)"><Th>{tr('finance:FinanceOverview.period')}</Th><Th right>{tr('finance:FinanceOverview.income')}</Th><Th right>{tr('finance:FinanceOverview.expenses')}</Th><Th right>{tr('finance:FinanceOverview.netCash')}</Th></tr></thead>
                        <tbody>
                            {t.series.map((r) => (
                                <tr key={r.key} className="border-b border-(--cms-line)">
                                    <td className={td}>{tv(r.label)}</td>
                                    <td className={`${td} text-end`}><Money value={r.income} /></td>
                                    <td className={`${td} text-end`}><Money value={r.expenses} /></td>
                                    <td className={`${td} text-end`}><Money value={r.net_cash} /></td>
                                </tr>
                            ))}
                        </tbody>
                        <tfoot><tr className="font-bold text-(--cms-ink)"><td className={td}>{tr('common:shared.total')}</td><td className={`${td} text-end`}><Money value={t.totals.income} /></td><td className={`${td} text-end`}><Money value={t.totals.expenses} /></td><td className={`${td} text-end`}><Money value={t.totals.net_cash} /></td></tr></tfoot>
                    </table>
                </div>
            </section>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <section className="cms-panel overflow-hidden lg:col-span-2" aria-labelledby="overdue-title">
                    <div className="flex items-center justify-between gap-2 px-4 pt-4">
                        <h2 id="overdue-title" className="flex items-center gap-2 text-sm font-bold text-(--cms-ink)"><FiFileText size={14} /> {tr('finance:FinanceOverview.overdueInvoices')}</h2>
                        <span className="text-xs text-(--cms-muted)">{tr('finance:FinanceOverview.overdue', { overdue_count: c.overdue_count, overdue_amount: formatINR(c.overdue_amount) })}</span>
                    </div>
                    {data.overdue_invoices.length === 0 ? (
                        <EmptyPanel title={tr('finance:FinanceOverview.noOverdueInvoices')}>{tr('finance:FinanceOverview.everyIssuedInvoiceWithA')}</EmptyPanel>
                    ) : (
                        <div className="overflow-x-auto p-2">
                            <table className="w-full min-w-[640px] border-collapse">
                                <thead><tr className="border-b border-(--cms-line)"><Th>{tr('common:shared.invoice')}</Th><Th>{tr('finance:FinanceOverview.clientProject')}</Th><Th>{tr('common:shared.due')}</Th><Th right>{tr('common:shared.amount')}</Th><Th right>{tr('common:shared.outstanding')}</Th><Th right>{tr('finance:FinanceOverview.days')}</Th><Th>{tr('common:shared.status')}</Th></tr></thead>
                                <tbody>
                                    {data.overdue_invoices.map((r) => (
                                        <tr key={r.id} className="border-b border-(--cms-line)">
                                            <td className={td}><Link className="font-semibold text-(--cms-accent-text) hover:underline" to={rolePath(`/projects/${r.project_id}/finance`)}>{r.invoice_no}</Link></td>
                                            <td className={td}>{r.client_name}<span className="block text-xs text-(--cms-muted)">{r.project_name}</span></td>
                                            <td className={td}>{formatDate(r.due_date)}<span className="block text-xs text-(--cms-muted)">{tr('finance:FinanceOverview.issued', { invoice_date: formatDate(r.invoice_date) })}</span></td>
                                            <td className={`${td} text-end`}><Money value={r.gross_amount} /></td>
                                            <td className={`${td} text-end font-semibold`}><Money value={r.outstanding_amount} /></td>
                                            <td className={`${td} text-end`}>{r.days_overdue}</td>
                                            <td className={td}><Badge tone="danger">{tv(r.status)}</Badge></td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </section>

                <section className="cms-panel p-4" aria-labelledby="payroll-title">
                    <h2 id="payroll-title" className="text-sm font-bold text-(--cms-ink)">{tr('finance:FinanceOverview.payrollStatus')}</h2>
                    {!payroll.visible ? (
                        <p className="mt-3 text-[13px] text-(--cms-muted)">{payroll.reason}</p>
                    ) : !payroll.run ? (
                        <div className="mt-3 text-[13px] text-(--cms-muted)">
                            <p>{tr('finance:FinanceOverview.noPayrollRunExistsFor', { value: payroll.month.slice(0, 7) })}</p>
                            <p className="mt-1">{tr('finance:FinanceOverview.staffHaveASalaryOn', { eligible_staff: payroll.eligible_staff })}</p>
                            <Link className="mt-3 inline-block font-semibold text-(--cms-accent-text) hover:underline" to={rolePath('/finance/payroll')}>{tr('finance:FinanceOverview.openPayroll')}</Link>
                        </div>
                    ) : (
                        <dl className="mt-3 grid grid-cols-2 gap-2 text-[13px]">
                            <dt className="text-(--cms-muted)">{tr('finance:FinanceOverview.month')}</dt><dd className="text-end">{payroll.month.slice(0, 7)}</dd>
                            <dt className="text-(--cms-muted)">{tr('common:shared.status')}</dt><dd className="text-end"><Badge tone="info">{tv(payroll.run.status.replace('_', ' '))}</Badge></dd>
                            <dt className="text-(--cms-muted)">{tr('common:shared.staff')}</dt><dd className="text-end">{payroll.run.staff_count}</dd>
                            <dt className="text-(--cms-muted)">{tr('finance:FinanceOverview.totalPayroll')}</dt><dd className="text-end"><Money value={payroll.run.total_payroll} /></dd>
                            <dt className="text-(--cms-muted)">{tr('common:shared.paid')}</dt><dd className="text-end"><Money value={payroll.run.paid} /></dd>
                            <dt className="text-(--cms-muted)">{tr('common:shared.outstanding')}</dt><dd className="text-end"><Money value={payroll.run.outstanding} /></dd>
                        </dl>
                    )}
                </section>
            </div>
            {error && <p role="alert" className="text-[13px] text-(--cms-danger)">{error}</p>}
        </div>
    );
};

export default FinanceOverview;
