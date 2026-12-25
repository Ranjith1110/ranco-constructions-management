import { useState } from 'react';
import { FiCheck } from 'react-icons/fi';
import { Badge, EmptyPanel, ErrorNotice, StatCard } from '../projects/projectUi';
import { useResource } from '../projects/projectHooks';
import { fieldApi, inr, initials, STATUS, statusOf } from './fieldApi';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';

const TONE = { success: 'text-(--cms-success)', warning: 'text-(--cms-warning)', danger: 'text-(--cms-danger)', info: 'text-(--cms-info)' };
const FILL = {
    success: 'border-(--cms-success-line) bg-(--cms-success-bg) text-(--cms-success)',
    warning: 'border-(--cms-warning-line) bg-(--cms-warning-bg) text-(--cms-warning)',
    danger: 'border-(--cms-danger-line) bg-(--cms-danger-bg) text-(--cms-danger)',
    info: 'border-(--cms-info-line) bg-(--cms-info-bg) text-(--cms-info)',
};

const StatusButtons = ({ worker, pending, onMark }) => {
    useLanguage();
    const shown = pending ?? worker.status;
    return (
        <div role="group" aria-label={tr('fieldOperations:DailyAttendance.attendanceFor', { name: worker.name })} className="grid grid-cols-4 gap-2">
            {STATUS.map((s) => {
                const on = shown === s.key;
                return (
                    <button key={s.key} type="button" aria-pressed={on} aria-label={`${s.label} — ${worker.name}`} title={s.label} disabled={!worker.can_mark || Boolean(pending)} onClick={() => onMark(worker, s.key)}
                        className={`flex h-11 min-w-11 items-center justify-center gap-1 rounded-lg border text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${on ? `${FILL[s.tone]} ring-2 ring-current` : 'border-(--cms-line) bg-transparent text-(--cms-ink-2) hover:bg-(--cms-hover)'}`}>
                        {on && <FiCheck size={13} aria-hidden="true" />}{s.code}
                    </button>
                );
            })}
        </div>
    );
};

/** The daily roster for one project and date. Remounted (key) whenever the project or date changes, so a previous project's data never lingers. */
const DailyAttendance = ({ projectId, date, version, notify, onChanged }) => {
    useLanguage();
    const { can } = usePermissions();
    const { data, error, loading, reload } = useResource((signal) => fieldApi.daily({ project_id: projectId, date }, signal), [projectId, date, version]);
    const [view, setView] = useState(null); // server answer after a save, replaces the loaded data
    const [pending, setPending] = useState({});
    const [search, setSearch] = useState('');
    const source = view ?? data;
    const d = source && { ...source, can_mark: source.can_mark && can('labour.mark_attendance') };

    const mark = async (worker, status) => {
        if (worker.status === status) return; // repeating the saved status is a no-op
        setPending((p) => ({ ...p, [worker.assignment_id]: status }));
        try {
            const res = await fieldApi.mark({ project_id: projectId, assignment_id: worker.assignment_id, work_date: date, status });
            if (res.daily) setView(res.daily); else reload();
            notify(`${worker.name}: ${statusOf(status).label}`);
            onChanged();
        } catch (e) {
            notify(e.message ?? tr('fieldOperations:DailyAttendance.attendanceCouldNotBeSaved'), 'error');
        } finally {
            setPending((p) => Object.fromEntries(Object.entries(p).filter(([k]) => Number(k) !== worker.assignment_id)));
        }
    };

    if (error && !d) return <ErrorNotice message={error} onRetry={reload} />;
    if (loading && !d) return <div className="cms-panel h-40 animate-pulse" aria-busy="true" aria-label={tr('fieldOperations:DailyAttendance.loadingAttendance')} />;
    const s = d.summary;
    const list = d.workers.filter((w) => !search || w.name.toLowerCase().includes(search.toLowerCase()) || (w.category_name ?? '').toLowerCase().includes(search.toLowerCase()));
    return (
        <div className="flex flex-col gap-4">
            <section aria-label={tr('fieldOperations:DailyAttendance.dailyAttendanceSummary')} className="flex flex-col gap-3">
                <p className="text-[13px] font-semibold text-(--cms-ink)" role="status">{tr('fieldOperations:msg.marked', { count: s.total_workers, marked: s.marked })}</p>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3 xl:grid-cols-7">
                    <StatCard label={tr('fieldOperations:DailyAttendance.totalWorkers')} value={s.total_workers} />
                    <StatCard label={tr('fieldOperations:DailyAttendance.marked2')} value={s.marked} />
                    <StatCard label={tr('common:shared.present')} value={s.present} tone={TONE.success} />
                    <StatCard label={tr('common:shared.halfDay')} value={s.half} tone={TONE.warning} />
                    <StatCard label={tr('common:shared.absent')} value={s.absent} tone={TONE.danger} />
                    <StatCard label={tr('common:shared.leave')} value={s.leave} tone={TONE.info} />
                    <StatCard label={tr('fieldOperations:DailyAttendance.notMarked')} value={s.not_marked} />
                </div>
            </section>
            {!d.can_mark && d.workers.length > 0 && <p className="text-[13px] text-(--cms-muted)">{d.workers[0].blocked_reason ?? tr('fieldOperations:DailyAttendance.attendanceCanBeViewedBut')}</p>}
            {d.workers.length === 0 ? (
                <EmptyPanel title={tr('fieldOperations:DailyAttendance.noWorkersOnThisProject')}>{tr('fieldOperations:DailyAttendance.assignLabourToTheProject')}</EmptyPanel>
            ) : (
                <>
                    {d.workers.length > 8 && <input type="search" aria-label={tr('fieldOperations:DailyAttendance.searchWorkers')} placeholder={tr('fieldOperations:DailyAttendance.searchWorkerOrCategory')} value={search} onChange={(e) => setSearch(e.target.value)} className="cms-field-control w-full max-w-sm bg-transparent px-3 py-2 text-[13px]" />}
                    <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
                        {list.map((w) => {
                            const st = statusOf(pending[w.assignment_id] ?? w.status);
                            return (
                                <li key={w.assignment_id} className="cms-panel flex flex-col gap-3 p-3">
                                    <div className="flex items-start gap-3">
                                        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-(--cms-selection) text-xs font-bold text-(--cms-ink)">{initials(w.name)}</span>
                                        <div className="min-w-0 flex-1">
                                            <p className="break-words text-sm font-bold text-(--cms-ink)">{w.name}</p>
                                            <p className="text-xs text-(--cms-muted)">{w.category_name ?? tr('common:shared.noCategory')}{w.phases.length > 0 ? ` · ${w.phases.join(', ')}` : ''}</p>
                                            {w.earned !== undefined && w.earned !== null && <p className="text-xs text-(--cms-muted)">{tr('fieldOperations:DailyAttendance.earnedAtDay', { earned: inr(w.earned), daily_wage: inr(w.daily_wage) })}</p>}
                                            {w.daily_wage !== undefined && w.earned === null && w.daily_wage !== null && <p className="text-xs text-(--cms-muted)">{inr(w.daily_wage)}/day</p>}
                                        </div>
                                        <Badge tone={st ? st.tone : 'neutral'}>{pending[w.assignment_id] ? tr('common:shared.saving') : st ? st.label : tr('fieldOperations:DailyAttendance.notMarked')}</Badge>
                                    </div>
                                    <StatusButtons worker={w} pending={pending[w.assignment_id]} onMark={mark} />
                                    {w.blocked_reason && d.can_mark && <p className="text-xs text-(--cms-muted)">{w.blocked_reason}</p>}
                                </li>
                            );
                        })}
                    </ul>
                    {list.length === 0 && <p className="text-[13px] text-(--cms-muted)">{tr('fieldOperations:DailyAttendance.noWorkerMatches', { search })}</p>}
                </>
            )}
            <p className="text-xs text-(--cms-muted)">{tr('fieldOperations:DailyAttendance.pPresentHalfDayA')}</p>
        </div>
    );
};

export default DailyAttendance;
