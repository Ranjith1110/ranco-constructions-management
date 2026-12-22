import pool from '../config/db.js';
import { env } from '../config/env.js';
import { PROJECT_SELECT, statistics, where } from '../models/projectModel.js';
import { PROJECT_STATUSES } from '../utils/projectConstants.js';
import { isRefused } from '../config/permissionCatalog.js';
import { PORTFOLIO_EXCLUDED_STATUSES, RECENT_LIMIT, STAGE_LIMIT, TIMELINE_LIMIT, VARIANCE_BAND_POINTS, VARIANCE_CHART_LIMIT } from '../config/dashboardConfig.js';
import { scopeEngineerId } from './projectAccess.js';
import { INTERNAL_ROLES } from '../config/roles.js';

// Command Center aggregation. Every figure is calculated here, on the server, from the live project records, with the same
// scope (soft-deleted excluded, site engineers limited to their projects) and the same predicates as the Projects list:
// the KPI "with issues" uses the has_issues column of PROJECT_SELECT, which is the predicate behind /api/projects?issues=true.
// Nothing is stored: no dashboard tables, no cached percentages.

const DEFINITIONS = Object.freeze({
    total_projects: 'Live (not deleted) projects you may see.',
    ongoing_projects: 'Projects whose stored status is Ongoing.',
    completed_projects: 'Projects whose stored status is Completed (set automatically when every phase is 100%).',
    with_issues: 'Distinct open projects (not Completed or Cancelled) that have at least one unfinished phase marked blocked or delayed. A project with several such phases counts once.',
    total_budget: 'Sum of the original project budgets. Approved change orders, contract value, BOQ cost and actual expenses are separate figures and are not included.',
    portfolio_progress: 'Budget-weighted: sum(project progress x project budget) / sum(project budget), over every non-cancelled live project with a budget. Projects with no phases count as 0%. If no project has a budget the plain average is shown and labelled as such.',
    projects_by_stage: 'Current stage of each project = the first unfinished phase by sequence (stored on the project by the progress engine). Phase names are the company\'s own and are never merged.',
    timeline: 'Projects with both planned dates. Projects without them are listed as unscheduled and no date is invented.',
    schedule_variance: `Planned-days elapsed / planned duration, clamped 0-100%, compared with actual progress. Variance = actual - expected, in percentage points; beyond +/-${VARIANCE_BAND_POINTS} points is ahead or behind. Only Planning and Ongoing projects with both planned dates take part.`,
    recent_projects: 'The most recently created projects.',
});

const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const round2 = (v) => Math.round(Number(v) * 100) / 100;

const scopeFor = (user) => {
    const values = [];
    const clause = where({ scopeEngineerId: scopeEngineerId(user) }, values);
    return { values, clause, source: `(${PROJECT_SELECT} WHERE ${clause}) t` };
};

/** Pure schedule calculation (also used by the tests). Dates are YYYY-MM-DD strings. Returns null when it cannot be calculated. */
export function scheduleVariance({ plannedStart, plannedEnd, progress, today }) {
    if (!plannedStart || !plannedEnd) return null;
    const day = 86400000;
    const s = Date.parse(`${plannedStart}T00:00:00Z`); const e = Date.parse(`${plannedEnd}T00:00:00Z`); const t = Date.parse(`${today}T00:00:00Z`);
    if (![s, e, t].every(Number.isFinite) || e < s) return null;
    const total = (e - s) / day;
    let expected;
    if (total === 0) expected = t >= e ? 100 : 0;
    else expected = Math.min(100, Math.max(0, ((t - s) / day / total) * 100));
    const actual = Math.min(100, Math.max(0, Number(progress) || 0));
    const variance = actual - expected;
    const state = variance < -VARIANCE_BAND_POINTS ? 'behind' : variance > VARIANCE_BAND_POINTS ? 'ahead' : 'on_track';
    return { expected: round2(expected), actual: round2(actual), variance: round2(variance), state };
}

export async function summary(user, { today } = {}) {
    if (!INTERNAL_ROLES.includes(user.role)) {
        // Client and Vendor workspaces have no approved dashboard policy yet: nothing about company projects is returned.
        return { restricted: true, reason: 'No project dashboard has been approved for your role yet.', metadata: { role: user.role } };
    }
    if (isRefused(user.refused, 'projects.view')) {
        return { restricted: true, reason: 'Viewing projects has been turned off for your account.', metadata: { role: user.role } };
    }
    const sc = scopeFor(user);
    const businessDay = today ?? (await pool.query('SELECT to_char((now() AT TIME ZONE $1)::date, \'YYYY-MM-DD\') AS d', [env.businessTimeZone])).rows[0].d;
    const excluded = PORTFOLIO_EXCLUDED_STATUSES;

    const [stats, byStatus, byStage, portfolio, recent, rowsForSchedule, timeline, unscheduled] = await Promise.all([
        statistics(pool, scopeEngineerId(user)),
        pool.query(`SELECT status, COUNT(*)::int AS count, COALESCE(SUM(budget), 0)::float8 AS budget FROM ${sc.source} GROUP BY status`, sc.values),
        pool.query(`SELECT COALESCE(NULLIF(p.stage, ''), 'No Phases') AS stage, COUNT(*)::int AS count
                      FROM ${sc.source} JOIN projects p ON p.id = t.id GROUP BY 1 ORDER BY count DESC, stage ASC`, sc.values),
        pool.query(`SELECT COUNT(*)::int AS included,
                           COUNT(*) FILTER (WHERE status = 'Completed')::int AS completed,
                           COUNT(*) FILTER (WHERE budget > 0)::int AS weighted_projects,
                           COUNT(*) FILTER (WHERE budget <= 0)::int AS zero_budget,
                           COALESCE(SUM(budget) FILTER (WHERE budget > 0), 0)::numeric AS weight_total,
                           COALESCE(SUM(budget::numeric * overall_progress::numeric) FILTER (WHERE budget > 0), 0)::numeric AS weighted_sum,
                           COALESCE(AVG(overall_progress::numeric), 0)::numeric AS simple_average
                      FROM ${sc.source} WHERE status <> ALL($${sc.values.length + 1}::text[])`, [...sc.values, excluded]),
        pool.query(`SELECT id, name, client_name, budget, overall_progress AS progress, status, phase_count, created_at
                      FROM ${sc.source} ORDER BY created_at DESC, id DESC LIMIT ${RECENT_LIMIT}`, sc.values),
        pool.query(`SELECT id, name, status, overall_progress AS progress, planned_start, planned_end
                      FROM ${sc.source} WHERE status IN ('Planning', 'Ongoing')`, sc.values),
        pool.query(`SELECT t.id, t.name, t.status, t.overall_progress AS progress, t.planned_start, t.planned_end, t.actual_start, to_char(p.actual_end, 'YYYY-MM-DD') AS actual_end, COUNT(*) OVER ()::int AS scheduled_total
                      FROM ${sc.source} JOIN projects p ON p.id = t.id
                     WHERE t.planned_start IS NOT NULL AND t.planned_end IS NOT NULL
                     ORDER BY t.planned_start ASC, t.id ASC LIMIT ${TIMELINE_LIMIT}`, sc.values),
        pool.query(`SELECT id, name, status FROM ${sc.source} WHERE planned_start IS NULL OR planned_end IS NULL ORDER BY created_at DESC, id DESC LIMIT 10`, sc.values),
    ]);

    // Status distribution: every canonical status is present (zero when empty); any legacy status value is kept, so the total always reconciles.
    const statusMap = new Map(byStatus.rows.map((r) => [r.status, r]));
    const statuses = [...PROJECT_STATUSES, ...byStatus.rows.map((r) => r.status).filter((s) => !PROJECT_STATUSES.includes(s))];
    const totalProjects = stats.total;
    const projectsByStatus = statuses.map((status) => {
        const count = num(statusMap.get(status)?.count);
        return { status, count, percent: totalProjects ? round2((count / totalProjects) * 100) : 0 };
    });

    const stageRows = byStage.rows;
    const top = stageRows.slice(0, STAGE_LIMIT).map((r) => ({ stage: r.stage, count: r.count }));
    const otherCount = stageRows.slice(STAGE_LIMIT).reduce((a, r) => a + r.count, 0);

    const pf = portfolio.rows[0];
    let portfolioProgress;
    if (!pf.included) portfolioProgress = { percent: null, method: null, included: 0, completed: 0, note: 'No eligible projects yet.' };
    else if (num(pf.weight_total) > 0) portfolioProgress = { percent: round2(Number(pf.weighted_sum) / Number(pf.weight_total)), method: 'budget_weighted', included: pf.included, completed: pf.completed, weighted_projects: pf.weighted_projects, zero_budget_projects: pf.zero_budget, note: pf.zero_budget ? `${pf.zero_budget} project(s) without a budget carry no weight.` : null };
    else portfolioProgress = { percent: round2(Number(pf.simple_average)), method: 'simple_average', included: pf.included, completed: pf.completed, weighted_projects: 0, zero_budget_projects: pf.zero_budget, note: 'No project has a budget, so the plain average of project progress is shown.' };

    const variances = rowsForSchedule.rows.map((r) => ({ id: r.id, name: r.name, status: r.status, planned_start: r.planned_start, planned_end: r.planned_end, ...scheduleVariance({ plannedStart: r.planned_start, plannedEnd: r.planned_end, progress: r.progress, today: businessDay }) ?? {} }))
        .filter((r) => r.variance !== undefined);
    const countState = (s) => variances.filter((r) => r.state === s).length;
    const chartRows = [...variances].sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance) || a.id - b.id).slice(0, VARIANCE_CHART_LIMIT);
    const notScheduled = rowsForSchedule.rows.length - variances.length;

    const tl = timeline.rows.map((r) => ({
        id: r.id, name: r.name, status: r.status, progress: num(r.progress), planned_start: r.planned_start, planned_end: r.planned_end,
        actual_start: r.actual_start, actual_end: r.actual_end,
        overdue: !['Completed', 'Cancelled'].includes(r.status) && r.planned_end < businessDay,
        not_started: r.planned_start > businessDay,
    }));

    return {
        kpis: { total_projects: stats.total, ongoing_projects: stats.ongoing, completed_projects: stats.completed, projects_with_issues: stats.with_issues, total_budget: stats.total_budget },
        portfolioProgress,
        // Legacy keys of the original endpoint are kept so existing callers continue to work.
        byStatus: projectsByStatus.map(({ status, count }) => ({ status, count })),
        byStage: top.map(({ stage, count }) => ({ stage, count })),
        projectsByStatus: { total: totalProjects, items: projectsByStatus },
        projectsByStage: { total: totalProjects, items: top, other: otherCount },
        timeline: { today: businessDay, items: tl, scheduled_total: timeline.rows[0]?.scheduled_total ?? 0, shown: tl.length, unscheduled: unscheduled.rows, unscheduled_total: await unscheduledCount(sc) },
        scheduleVariance: { items: chartRows, eligible: variances.length, behind: countState('behind'), on_track: countState('on_track'), ahead: countState('ahead'), without_dates: notScheduled, band_points: VARIANCE_BAND_POINTS },
        recentProjects: recent.rows.map((r) => ({ id: r.id, name: r.name, client_name: r.client_name, budget: num(r.budget), progress: num(r.progress), status: r.status, phase_count: r.phase_count })),
        metadata: { generated_at: new Date().toISOString(), timezone: env.businessTimeZone, today: businessDay, scope: user.role === 'site_engineer' ? 'assigned_projects' : 'all_projects', definitions: DEFINITIONS },
    };
}

async function unscheduledCount(sc) {
    return (await pool.query(`SELECT COUNT(*)::int AS n FROM ${sc.source} WHERE planned_start IS NULL OR planned_end IS NULL`, sc.values)).rows[0].n;
}
