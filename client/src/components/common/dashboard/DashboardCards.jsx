import { tv } from '../../../i18n/values';
import { Link } from 'react-router-dom';
import Chart from 'react-apexcharts';
import { useTheme } from '../themeContext';
import { axisLabelStyle, baseChartOptions, getChartTokens, onBarText, statusChartColor } from '../chartTheme';
import DashboardCard from '../DashboardCard';
import { formatINR, formatINRCompact } from '../projects/projectFormat';
import { projectStatusClass } from '../projects/projectConstants';
import { Badge, ProgressBar } from '../projects/projectUi';
import { VARIANCE_LABEL, pct, shortDate, signed, timelineLayout } from './dashboardFormat';
import { tr, useLanguage } from '../../../i18n';

export const Empty = ({ children }) => {
    useLanguage();
    return <p className="rounded-lg border border-dashed border-(--cms-line) px-4 py-8 text-center text-sm text-(--cms-muted)">{children}</p>;
};

const seriesColor = (t, i) => t.series[i % t.series.length];

/* ---------- Portfolio progress (budget-weighted) ---------- */
export function PortfolioProgressCard({ data }) {
    useLanguage();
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
        <DashboardCard title={tr('dashboard:DashboardCards.overallPortfolioProgress')} subtitle={data.method === 'simple_average' ? tr('dashboard:DashboardCards.plainAverageNoBudgetsSet') : tr('dashboard:DashboardCards.weightedByProjectBudget')}>
            {available ? (
                <div role="img" aria-label={tr('dashboard:DashboardCards.overallPortfolioProgress2', { value: pct(value) })}>
                    <Chart options={options} series={[value]} type="radialBar" height={220} />
                </div>
            ) : <Empty>{tr('dashboard:DashboardCards.noEligibleProjectsYetSo')}</Empty>}
            <dl className="mt-2 grid grid-cols-3 gap-2 text-center text-xs text-(--cms-muted)">
                <div><dt>{tr('dashboard:DashboardCards.included')}</dt><dd className="m-0 text-base font-bold text-(--cms-ink) tabular-nums">{data.included ?? 0}</dd></div>
                <div><dt>{tr('common:shared.completed')}</dt><dd className="m-0 text-base font-bold text-(--cms-ink) tabular-nums">{data.completed ?? 0}</dd></div>
                <div><dt>{tr('dashboard:DashboardCards.noBudget')}</dt><dd className="m-0 text-base font-bold text-(--cms-ink) tabular-nums">{data.zero_budget_projects ?? 0}</dd></div>
            </dl>
            {data.note && <p className="mt-2 text-xs text-(--cms-muted)">{data.note}</p>}
        </DashboardCard>
    );
}

/* ---------- Projects by status (click a bar to open the filtered list) ---------- */
export function StatusChartCard({ data, onOpen }) {
    useLanguage();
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
        xaxis: { categories: items.map((i) => tv(i.status)), labels: { ...axisLabelStyle(isDarkMode), formatter: (v) => String(Math.round(v)) }, tickAmount: Math.min(4, Math.max(1, ...items.map((i) => i.count))) },
        yaxis: { labels: { ...axisLabelStyle(isDarkMode), minWidth: 76, maxWidth: 120 } },
        tooltip: { ...base.tooltip, y: { formatter: (v) => `${v} project${v === 1 ? '' : 's'}` } },
        dataLabels: { enabled: true, style: { colors: [onBarText(isDarkMode)] }, formatter: (v) => (v ? v : '') },
    };
    return (
        <DashboardCard title={tr('dashboard:DashboardCards.projectsByStatus')} subtitle={tr('dashboard:DashboardCards.selectABarOrA')}>
            <Chart options={options} series={[{ name: tr('common:more.t53e890d5'), data: items.map((i) => i.count) }]} type="bar" height={Math.max(200, items.length * 44)} />
            <ul className="mt-2 grid gap-1 text-sm">
                {items.map((i) => (
                    <li key={i.status}><button type="button" onClick={() => onOpen(i.status)} className="flex w-full items-center justify-between rounded-md px-2 py-1 text-start hover:bg-(--cms-hover)"><span>{tv(i.status)}</span><span className="tabular-nums text-(--cms-muted)">{i.count} · {pct(i.percent)}</span></button></li>
                ))}
            </ul>
            {none && <p className="mt-2 text-xs text-(--cms-muted)">{tr('dashboard:DashboardCards.noProjectsYet')}</p>}
        </DashboardCard>
    );
}

/* ---------- Projects by stage ---------- */
export function StageChartCard({ data }) {
    useLanguage();
    const { isDarkMode } = useTheme();
    const t = getChartTokens(isDarkMode);
    const base = baseChartOptions(isDarkMode);
    const items = [...data.items, ...(data.other ? [{ stage: 'Other stages', count: data.other }] : [])];
    const options = {
        ...base,
        chart: { ...base.chart, type: 'bar' },
        plotOptions: { bar: { horizontal: true, barHeight: '58%', borderRadius: 4 } },
        colors: [t.series[0]],
        xaxis: { categories: items.map((i) => tv(i.stage)), labels: { ...axisLabelStyle(isDarkMode), formatter: (v) => String(Math.round(v)) }, tickAmount: Math.min(4, Math.max(1, ...items.map((i) => i.count))) },
        yaxis: { labels: { ...axisLabelStyle(isDarkMode), maxWidth: 140 } },
        tooltip: { ...base.tooltip, y: { formatter: (v) => `${v} project${v === 1 ? '' : 's'}` } },
        dataLabels: { enabled: true, style: { colors: [onBarText(isDarkMode)] } },
    };
    return (
        <DashboardCard title={tr('dashboard:DashboardCards.projectsByStage')} subtitle={tr('dashboard:DashboardCards.currentPhaseOfEachProject')}>
            {items.length ? <Chart options={options} series={[{ name: tr('common:more.t53e890d5'), data: items.map((i) => i.count) }]} type="bar" height={Math.max(200, items.length * 40)} /> : <Empty>{tr('dashboard:DashboardCards.noProjectsYetSoNo')}</Empty>}
        </DashboardCard>
    );
}

/* ---------- Gantt-style timeline (HTML/CSS, contained scroll) ---------- */
export function TimelineCard({ data, rolePath }) {
    useLanguage();
    const layout = timelineLayout(data.items, data.today);
    return (
        <DashboardCard title={tr('dashboard:DashboardCards.projectTimeline')} subtitle={data.scheduled_total > data.shown ? tr('dashboard:msg.timelineShowing', { shown: data.shown, total: data.scheduled_total }) : tr('dashboard:msg.timeline')}>
            {layout ? (
                <div className="max-h-[420px] overflow-auto rounded-lg border border-(--cms-line)" tabIndex={0} role="region" aria-label={tr('dashboard:DashboardCards.projectTimelineScrollable')}>
                    <div className="relative min-w-[640px]">
                        <div className="sticky top-0 z-10 flex h-7 items-end border-b border-(--cms-line) bg-(--cms-surface) ps-44" aria-hidden="true">
                            <div className="relative h-full flex-1">
                                {layout.ticks.map((tk) => <span key={tk.at} className="absolute bottom-1 -translate-x-1/2 text-[11px] text-(--cms-muted)" style={{ left: `${tk.at}%` }}>{tv(tk.label)}</span>)}
                            </div>
                        </div>
                        <ul className="m-0 list-none p-0">
                            {layout.rows.map((r) => (
                                <li key={r.id} className="flex h-10 items-center border-b border-(--cms-line) last:border-0">
                                    <Link to={rolePath(`/projects/${r.id}`)} className="w-44 shrink-0 truncate px-3 text-sm font-medium text-(--cms-ink) hover:underline" title={r.name}>{r.name}</Link>
                                    <div className="relative h-full flex-1">
                                        {layout.ticks.map((tk) => <span key={tk.at} className="absolute inset-y-0 w-px bg-(--cms-line)" style={{ left: `${tk.at}%` }} aria-hidden="true" />)}
                                        <Link to={rolePath(`/projects/${r.id}`)} className={`group absolute top-2.5 h-5 overflow-hidden rounded-md border ${r.overdue ? 'border-(--cms-danger)' : 'border-primary'} bg-(--cms-hover)`} style={{ left: `${r.left}%`, width: `${r.width}%` }}
                                            title={`${r.name}\n${shortDate(r.planned_start)} – ${shortDate(r.planned_end)}\n${tv(r.status)} · ${tr('dashboard:msg.percentComplete', { percent: pct(r.progress) })}${r.overdue ? ` · ${tr('dashboard:msg.pastEnd')}` : ''}${r.not_started ? ` · ${tr('dashboard:msg.notStarted')}` : ''}`}
                                            aria-label={`${r.name}, ${tr('dashboard:msg.fromTo', { from: shortDate(r.planned_start), to: shortDate(r.planned_end) })}, ${tr('dashboard:msg.percentComplete', { percent: pct(r.progress) })}${r.overdue ? `, ${tr('dashboard:msg.pastEnd')}` : ''}`}>
                                            <span className="block h-full bg-primary opacity-80" style={{ width: `${r.done}%` }} />
                                        </Link>
                                    </div>
                                </li>
                            ))}
                        </ul>
                        {layout.today !== null && (
                            <div className="pointer-events-none absolute bottom-0 top-0 z-[5]" style={{ left: `calc(11rem + (100% - 11rem) * ${layout.today / 100})` }}>
                                <span className="absolute -top-0 -translate-x-1/2 rounded bg-(--cms-danger-fill) px-1 text-[11px] font-semibold text-white">{tr('common:shared.today')}</span>
                                <span className="block h-full w-px bg-(--cms-danger)" />
                            </div>
                        )}
                    </div>
                </div>
            ) : <Empty>{tr('dashboard:DashboardCards.noProjectHasBothPlanned')}</Empty>}
            {data.unscheduled_total > 0 && (
                <div className="mt-3 text-sm">
                    <p className="font-semibold text-(--cms-ink)">{tr('dashboard:DashboardCards.unscheduled', { unscheduled_total: data.unscheduled_total })}</p>
                    <p className="text-xs text-(--cms-muted)">{tr('dashboard:DashboardCards.theseProjectsHaveNoPlanned')}</p>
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
    useLanguage();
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
        xaxis: { categories: items.map((i) => i.name), labels: { ...axisLabelStyle(isDarkMode), formatter: (v) => `${Math.round(v)}` }, title: { text: tr('dashboard:DashboardCards.percentagePointsActualExpected'), style: { color: t.text, fontSize: '11px', fontWeight: 400 } } },
        yaxis: { labels: { ...axisLabelStyle(isDarkMode), maxWidth: 130 } },
        tooltip: { ...base.tooltip, y: { formatter: (v) => signed(v) } },
        dataLabels: { enabled: false },
    };
    return (
        <DashboardCard title={tr('dashboard:DashboardCards.scheduleVariance')} subtitle={tr('dashboard:DashboardCards.actualProgressVsTimeElapsed', { band_points: data.band_points })}>
            <ul className="mb-3 flex flex-wrap gap-2 text-xs" aria-label={tr('dashboard:DashboardCards.varianceSummary')}>
                {['behind', 'on_track', 'ahead'].map((k) => <li key={k}><Badge tone={VARIANCE_TONE[k]}>{VARIANCE_LABEL[k]}: {data[k]}</Badge></li>)}
                {data.without_dates > 0 && <li><Badge>{tr('dashboard:DashboardCards.noDates', { without_dates: data.without_dates })}</Badge></li>}
            </ul>
            {items.length ? (
                <>
                    <Chart options={options} series={[{ name: tr('common:more.teb39bbf6'), data: items.map((i) => i.variance) }]} type="bar" height={Math.max(200, items.length * 36 + 40)} />
                    <div className="mt-3 max-h-56 overflow-auto">
                        <table className="w-full text-start text-xs">
                            <caption className="sr-only">{tr('dashboard:DashboardCards.scheduleVarianceByProject')}</caption>
                            <thead className="text-(--cms-muted)"><tr><th className="py-1 pe-2">{tr('common:shared.project')}</th><th className="pe-2">{tr('dashboard:DashboardCards.expected')}</th><th className="pe-2">{tr('dashboard:DashboardCards.actual')}</th><th>{tr('dashboard:DashboardCards.variance')}</th></tr></thead>
                            <tbody>{items.map((i) => (
                                <tr key={i.id} className="border-t border-(--cms-line)">
                                    <td className="max-w-[10rem] truncate py-1 pe-2"><Link className="hover:underline" to={rolePath(`/projects/${i.id}`)}>{i.name}</Link></td>
                                    <td className="pe-2 tabular-nums">{pct(i.expected)}</td><td className="pe-2 tabular-nums">{pct(i.actual)}</td>
                                    <td><Badge tone={VARIANCE_TONE[i.state]}>{VARIANCE_LABEL[i.state]} {signed(i.variance)}</Badge></td>
                                </tr>))}</tbody>
                        </table>
                    </div>
                </>
            ) : <Empty>{tr('dashboard:DashboardCards.noPlanningOrOngoingProject')}</Empty>}
        </DashboardCard>
    );
}

/* ---------- Recent projects ---------- */
export function RecentProjectsCard({ items, showBudget, rolePath, onViewAll, onOpen }) {
    useLanguage();
    return (
        <DashboardCard title={tr('dashboard:DashboardCards.recentProjects')} subtitle={tr('dashboard:DashboardCards.mostRecentlyCreated')} headerRight={<button type="button" onClick={onViewAll} className="text-sm font-semibold text-primary hover:underline">{tr('dashboard:DashboardCards.viewAll')}</button>}>
            {items.length ? (
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] text-start text-sm">
                        <thead className="text-xs text-(--cms-muted)"><tr><th className="py-2 pe-3">{tr('common:shared.project')}</th><th className="pe-3">{tr('common:shared.client')}</th>{showBudget && <th className="pe-3 text-end">{tr('common:shared.budget')}</th>}<th className="w-40 pe-3">{tr('dashboard:DashboardCards.progress')}</th><th>{tr('common:shared.status')}</th></tr></thead>
                        <tbody>
                            {items.map((p) => (
                                <tr key={p.id} className="cursor-pointer border-t border-(--cms-line) hover:bg-(--cms-hover)" onClick={() => onOpen(p.id)}>
                                    <td className="max-w-[14rem] truncate py-2 pe-3 font-medium"><Link to={rolePath(`/projects/${p.id}`)} onClick={(e) => e.stopPropagation()} className="hover:underline">{p.name}</Link></td>
                                    <td className="max-w-[10rem] truncate pe-3 text-(--cms-muted)">{p.client_name || '—'}</td>
                                    {showBudget && <td className="pe-3 text-end tabular-nums" title={formatINR(p.budget)}>{formatINRCompact(p.budget)}</td>}
                                    <td className="pe-3"><div className="flex items-center gap-2"><ProgressBar value={p.progress} className="flex-1" /><span className="w-10 text-end text-xs tabular-nums">{pct(p.progress)}</span></div></td>
                                    <td><span className={projectStatusClass(p.status)}>{tv(p.status)}</span></td>
                                </tr>))}
                        </tbody>
                    </table>
                </div>
            ) : <Empty>{tr('dashboard:DashboardCards.noProjectsYet')}</Empty>}
        </DashboardCard>
    );
}
