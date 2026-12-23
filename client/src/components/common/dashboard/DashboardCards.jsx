import { Link } from 'react-router-dom';
import Chart from 'react-apexcharts';
import { useTheme } from '../themeContext';
import { axisLabelStyle, baseChartOptions, getChartTokens, onBarText, statusChartColor } from '../chartTheme';
import DashboardCard from '../DashboardCard';
import { formatINR, formatINRCompact } from '../projects/projectFormat';
import { projectStatusClass } from '../projects/projectConstants';
import { Badge, ProgressBar } from '../projects/projectUi';
import { VARIANCE_LABEL, pct, shortDate, signed, timelineLayout } from './dashboardFormat';

export const Empty = ({ children }) => <p className="rounded-lg border border-dashed border-(--cms-line) px-4 py-8 text-center text-sm text-(--cms-muted)">{children}</p>;

const seriesColor = (t, i) => t.series[i % t.series.length];

/* ---------- Portfolio progress (budget-weighted) ---------- */
export function PortfolioProgressCard({ data }) {
    const { isDarkMode } = useTheme();
    const t = getChartTokens(isDarkMode);
    const base = baseChartOptions(isDarkMode);
    const available = data.percent !== null && data.percent !== undefined;
    const value = available ? Number(data.percent) : 0;
    const options = {
        ...base,
        chart: { ...base.chart, type: 'radialBar', sparkline: { enabled: true } },
        plotOptions: { radialBar: { hollow: { size: '68%' }, track: { background: t.track, strokeWidth: '100%' }, dataLabels: { name: { show: false }, value: { offsetY: 8, color: t.strong, fontSize: '28px', fontWeight: 650, formatter: () => (available ? pct(value) : 'N/A') } } } },
        colors: [t.series[0]],
        stroke: { lineCap: 'round' },
        labels: ['Progress'],
    };
    return (
        <DashboardCard title="Overall portfolio progress" subtitle={data.method === 'simple_average' ? 'Plain average (no budgets set)' : 'Weighted by project budget'}>
            {available ? (
                <div role="img" aria-label={`Overall portfolio progress ${pct(value)}`}>
                    <Chart options={options} series={[value]} type="radialBar" height={220} />
                </div>
            ) : <Empty>No eligible projects yet, so there is no portfolio progress to show.</Empty>}
            <dl className="mt-2 grid grid-cols-3 gap-2 text-center text-xs text-(--cms-muted)">
                <div><dt>Included</dt><dd className="m-0 text-base font-bold text-(--cms-ink) tabular-nums">{data.included ?? 0}</dd></div>
                <div><dt>Completed</dt><dd className="m-0 text-base font-bold text-(--cms-ink) tabular-nums">{data.completed ?? 0}</dd></div>
                <div><dt>No budget</dt><dd className="m-0 text-base font-bold text-(--cms-ink) tabular-nums">{data.zero_budget_projects ?? 0}</dd></div>
            </dl>
            {data.note && <p className="mt-2 text-xs text-(--cms-muted)">{data.note}</p>}
        </DashboardCard>
    );
}

/* ---------- Projects by status (click a bar to open the filtered list) ---------- */
export function StatusChartCard({ data, onOpen }) {
    const { isDarkMode } = useTheme();
    const t = getChartTokens(isDarkMode);
    const base = baseChartOptions(isDarkMode);
    const items = data.items;
    const none = data.total === 0;
    const options = {
        ...base,
        chart: { ...base.chart, type: 'bar', events: { dataPointSelection: (_e, _c, cfg) => onOpen(items[cfg.dataPointIndex].status) } },
        plotOptions: { bar: { horizontal: true, barHeight: '58%', borderRadius: 4, distributed: true } },
        colors: items.map((it, i) => statusChartColor(isDarkMode, it.status, seriesColor(t, i))),
        xaxis: { categories: items.map((i) => i.status), labels: { ...axisLabelStyle(isDarkMode), formatter: (v) => String(Math.round(v)) }, tickAmount: Math.min(4, Math.max(1, ...items.map((i) => i.count))) },
        yaxis: { labels: { ...axisLabelStyle(isDarkMode), minWidth: 76, maxWidth: 120 } },
        tooltip: { ...base.tooltip, y: { formatter: (v) => `${v} project${v === 1 ? '' : 's'}` } },
        dataLabels: { enabled: true, style: { colors: [onBarText(isDarkMode)] }, formatter: (v) => (v ? v : '') },
    };
    return (
        <DashboardCard title="Projects by status" subtitle="Select a bar or a row to open that list">
            <Chart options={options} series={[{ name: 'Projects', data: items.map((i) => i.count) }]} type="bar" height={Math.max(200, items.length * 44)} />
            <ul className="mt-2 grid gap-1 text-sm">
                {items.map((i) => (
                    <li key={i.status}><button type="button" onClick={() => onOpen(i.status)} className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left hover:bg-(--cms-hover)"><span>{i.status}</span><span className="tabular-nums text-(--cms-muted)">{i.count} · {pct(i.percent)}</span></button></li>
                ))}
            </ul>
            {none && <p className="mt-2 text-xs text-(--cms-muted)">No projects yet.</p>}
        </DashboardCard>
    );
}

/* ---------- Projects by stage ---------- */
export function StageChartCard({ data }) {
    const { isDarkMode } = useTheme();
    const t = getChartTokens(isDarkMode);
    const base = baseChartOptions(isDarkMode);
    const items = [...data.items, ...(data.other ? [{ stage: 'Other stages', count: data.other }] : [])];
    const options = {
        ...base,
        chart: { ...base.chart, type: 'bar' },
        plotOptions: { bar: { horizontal: true, barHeight: '58%', borderRadius: 4 } },
        colors: [t.series[0]],
        xaxis: { categories: items.map((i) => i.stage), labels: { ...axisLabelStyle(isDarkMode), formatter: (v) => String(Math.round(v)) }, tickAmount: Math.min(4, Math.max(1, ...items.map((i) => i.count))) },
        yaxis: { labels: { ...axisLabelStyle(isDarkMode), maxWidth: 140 } },
        tooltip: { ...base.tooltip, y: { formatter: (v) => `${v} project${v === 1 ? '' : 's'}` } },
        dataLabels: { enabled: true, style: { colors: [onBarText(isDarkMode)] } },
    };
    return (
        <DashboardCard title="Projects by stage" subtitle="Current phase of each project">
            {items.length ? <Chart options={options} series={[{ name: 'Projects', data: items.map((i) => i.count) }]} type="bar" height={Math.max(200, items.length * 40)} /> : <Empty>No projects yet, so no stages to show.</Empty>}
        </DashboardCard>
    );
}

/* ---------- Gantt-style timeline (HTML/CSS, contained scroll) ---------- */
export function TimelineCard({ data, rolePath }) {
    const layout = timelineLayout(data.items, data.today);
    return (
        <DashboardCard title="Project timeline" subtitle={`Planned dates with completion overlay${data.scheduled_total > data.shown ? ` · showing ${data.shown} of ${data.scheduled_total}` : ''}`}>
            {layout ? (
                <div className="max-h-[420px] overflow-auto rounded-lg border border-(--cms-line)" tabIndex={0} role="region" aria-label="Project timeline, scrollable">
                    <div className="relative min-w-[640px]">
                        <div className="sticky top-0 z-10 flex h-7 items-end border-b border-(--cms-line) bg-(--cms-surface) pl-44" aria-hidden="true">
                            <div className="relative h-full flex-1">
                                {layout.ticks.map((tk) => <span key={tk.at} className="absolute bottom-1 -translate-x-1/2 text-[11px] text-(--cms-muted)" style={{ left: `${tk.at}%` }}>{tk.label}</span>)}
                            </div>
                        </div>
                        <ul className="m-0 list-none p-0">
                            {layout.rows.map((r) => (
                                <li key={r.id} className="flex h-10 items-center border-b border-(--cms-line) last:border-0">
                                    <Link to={rolePath(`/projects/${r.id}`)} className="w-44 shrink-0 truncate px-3 text-sm font-medium text-(--cms-ink) hover:underline" title={r.name}>{r.name}</Link>
                                    <div className="relative h-full flex-1">
                                        {layout.ticks.map((tk) => <span key={tk.at} className="absolute inset-y-0 w-px bg-(--cms-line)" style={{ left: `${tk.at}%` }} aria-hidden="true" />)}
                                        <Link to={rolePath(`/projects/${r.id}`)} className={`group absolute top-2.5 h-5 overflow-hidden rounded-md border ${r.overdue ? 'border-(--cms-danger)' : 'border-primary'} bg-(--cms-hover)`} style={{ left: `${r.left}%`, width: `${r.width}%` }}
                                            title={`${r.name}\n${shortDate(r.planned_start)} – ${shortDate(r.planned_end)}\n${r.status} · ${pct(r.progress)} complete${r.overdue ? ' · past planned end' : ''}${r.not_started ? ' · not started' : ''}`}
                                            aria-label={`${r.name}, ${shortDate(r.planned_start)} to ${shortDate(r.planned_end)}, ${pct(r.progress)} complete${r.overdue ? ', past planned end' : ''}`}>
                                            <span className="block h-full bg-primary opacity-80" style={{ width: `${r.done}%` }} />
                                        </Link>
                                    </div>
                                </li>
                            ))}
                        </ul>
                        {layout.today !== null && (
                            <div className="pointer-events-none absolute bottom-0 top-0 z-[5]" style={{ left: `calc(11rem + (100% - 11rem) * ${layout.today / 100})` }}>
                                <span className="absolute -top-0 -translate-x-1/2 rounded bg-(--cms-danger-fill) px-1 text-[11px] font-semibold text-white">Today</span>
                                <span className="block h-full w-px bg-(--cms-danger)" />
                            </div>
                        )}
                    </div>
                </div>
            ) : <Empty>No project has both planned dates yet. Set planned start and end dates on a project to see it here.</Empty>}
            {data.unscheduled_total > 0 && (
                <div className="mt-3 text-sm">
                    <p className="font-semibold text-(--cms-ink)">Unscheduled ({data.unscheduled_total})</p>
                    <p className="text-xs text-(--cms-muted)">These projects have no planned dates, so they are not drawn.</p>
                    <ul className="mt-1 flex flex-wrap gap-1.5">
                        {data.unscheduled.map((u) => <li key={u.id}><Link className="cms-badge" data-tone="neutral" to={rolePath(`/projects/${u.id}`)}>{u.name}</Link></li>)}
                    </ul>
                </div>
            )}
        </DashboardCard>
    );
}

/* ---------- Schedule variance ---------- */
const VARIANCE_TONE = { behind: 'danger', on_track: 'success', ahead: 'info' };
export function ScheduleVarianceCard({ data, rolePath }) {
    const { isDarkMode } = useTheme();
    const t = getChartTokens(isDarkMode);
    const base = baseChartOptions(isDarkMode);
    const items = data.items;
    const colorOf = (s) => (s === 'behind' ? t.negative : s === 'ahead' ? t.series[0] : t.positive);
    const options = {
        ...base,
        chart: { ...base.chart, type: 'bar' },
        plotOptions: { bar: { horizontal: true, barHeight: '55%', borderRadius: 3, distributed: true } },
        colors: items.map((i) => colorOf(i.state)),
        xaxis: { categories: items.map((i) => i.name), labels: { ...axisLabelStyle(isDarkMode), formatter: (v) => `${Math.round(v)}` }, title: { text: 'Percentage points (actual − expected)', style: { color: t.text, fontSize: '11px', fontWeight: 400 } } },
        yaxis: { labels: { ...axisLabelStyle(isDarkMode), maxWidth: 130 } },
        tooltip: { ...base.tooltip, y: { formatter: (v) => signed(v) } },
        dataLabels: { enabled: false },
    };
    return (
        <DashboardCard title="Schedule variance" subtitle={`Actual progress vs time elapsed · on track within ±${data.band_points} points`}>
            <ul className="mb-3 flex flex-wrap gap-2 text-xs" aria-label="Variance summary">
                {['behind', 'on_track', 'ahead'].map((k) => <li key={k}><Badge tone={VARIANCE_TONE[k]}>{VARIANCE_LABEL[k]}: {data[k]}</Badge></li>)}
                {data.without_dates > 0 && <li><Badge>No dates: {data.without_dates}</Badge></li>}
            </ul>
            {items.length ? (
                <>
                    <Chart options={options} series={[{ name: 'Variance', data: items.map((i) => i.variance) }]} type="bar" height={Math.max(200, items.length * 36 + 40)} />
                    <div className="mt-3 max-h-56 overflow-auto">
                        <table className="w-full text-left text-xs">
                            <caption className="sr-only">Schedule variance by project</caption>
                            <thead className="text-(--cms-muted)"><tr><th className="py-1 pr-2">Project</th><th className="pr-2">Expected</th><th className="pr-2">Actual</th><th>Variance</th></tr></thead>
                            <tbody>{items.map((i) => (
                                <tr key={i.id} className="border-t border-(--cms-line)">
                                    <td className="max-w-[10rem] truncate py-1 pr-2"><Link className="hover:underline" to={rolePath(`/projects/${i.id}`)}>{i.name}</Link></td>
                                    <td className="pr-2 tabular-nums">{pct(i.expected)}</td><td className="pr-2 tabular-nums">{pct(i.actual)}</td>
                                    <td><Badge tone={VARIANCE_TONE[i.state]}>{VARIANCE_LABEL[i.state]} {signed(i.variance)}</Badge></td>
                                </tr>))}</tbody>
                        </table>
                    </div>
                </>
            ) : <Empty>No Planning or Ongoing project has both planned dates, so there is nothing to compare yet.</Empty>}
        </DashboardCard>
    );
}

/* ---------- Recent projects ---------- */
export function RecentProjectsCard({ items, showBudget, rolePath, onViewAll, onOpen }) {
    return (
        <DashboardCard title="Recent projects" subtitle="Most recently created" headerRight={<button type="button" onClick={onViewAll} className="text-sm font-semibold text-primary hover:underline">View all</button>}>
            {items.length ? (
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left text-sm">
                        <thead className="text-xs text-(--cms-muted)"><tr><th className="py-2 pr-3">Project</th><th className="pr-3">Client</th>{showBudget && <th className="pr-3 text-right">Budget</th>}<th className="w-40 pr-3">Progress</th><th>Status</th></tr></thead>
                        <tbody>
                            {items.map((p) => (
                                <tr key={p.id} className="cursor-pointer border-t border-(--cms-line) hover:bg-(--cms-hover)" onClick={() => onOpen(p.id)}>
                                    <td className="max-w-[14rem] truncate py-2 pr-3 font-medium"><Link to={rolePath(`/projects/${p.id}`)} onClick={(e) => e.stopPropagation()} className="hover:underline">{p.name}</Link></td>
                                    <td className="max-w-[10rem] truncate pr-3 text-(--cms-muted)">{p.client_name || '—'}</td>
                                    {showBudget && <td className="pr-3 text-right tabular-nums" title={formatINR(p.budget)}>{formatINRCompact(p.budget)}</td>}
                                    <td className="pr-3"><div className="flex items-center gap-2"><ProgressBar value={p.progress} className="flex-1" /><span className="w-10 text-right text-xs tabular-nums">{pct(p.progress)}</span></div></td>
                                    <td><span className={projectStatusClass(p.status)}>{p.status}</span></td>
                                </tr>))}
                        </tbody>
                    </table>
                </div>
            ) : <Empty>No projects yet.</Empty>}
        </DashboardCard>
    );
}
