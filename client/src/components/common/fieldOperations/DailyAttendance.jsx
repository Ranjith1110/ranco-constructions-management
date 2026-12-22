import { useState } from 'react';
import { FiCheck } from 'react-icons/fi';
import { Badge, EmptyPanel, ErrorNotice, StatCard } from '../projects/projectUi';
import { useResource } from '../projects/projectHooks';
import { fieldApi, inr, initials, STATUS, statusOf } from './fieldApi';
import { usePermissions } from '../permissions/permissionContext';

const TONE = { success: 'text-(--cms-success)', warning: 'text-(--cms-warning)', danger: 'text-(--cms-danger)', info: 'text-(--cms-info)' };
const FILL = {
    success: 'border-(--cms-success-line) bg-(--cms-success-bg) text-(--cms-success)',
    warning: 'border-(--cms-warning-line) bg-(--cms-warning-bg) text-(--cms-warning)',
    danger: 'border-(--cms-danger-line) bg-(--cms-danger-bg) text-(--cms-danger)',
    info: 'border-(--cms-info-line) bg-(--cms-info-bg) text-(--cms-info)',
};

const StatusButtons = ({ worker, pending, onMark }) => {
    const shown = pending ?? worker.status;
    return (
        <div role="group" aria-label={`Attendance for ${worker.name}`} className="grid grid-cols-4 gap-2">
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
            notify(e.message ?? 'Attendance could not be saved', 'error');
        } finally {
            setPending((p) => Object.fromEntries(Object.entries(p).filter(([k]) => Number(k) !== worker.assignment_id)));
        }
    };

    if (error && !d) return <ErrorNotice message={error} onRetry={reload} />;
    if (loading && !d) return <div className="cms-panel h-40 animate-pulse" aria-busy="true" aria-label="Loading attendance" />;
    const s = d.summary;
    const list = d.workers.filter((w) => !search || w.name.toLowerCase().includes(search.toLowerCase()) || (w.category_name ?? '').toLowerCase().includes(search.toLowerCase()));
    return (
        <div className="flex flex-col gap-4">
            <section aria-label="Daily attendance summary" className="flex flex-col gap-3">
                <p className="text-[13px] font-semibold text-(--cms-ink)" role="status">{s.marked} of {s.total_workers} worker{s.total_workers === 1 ? '' : 's'} marked</p>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3 xl:grid-cols-7">
                    <StatCard label="Total workers" value={s.total_workers} />
                    <StatCard label="Marked" value={s.marked} />
                    <StatCard label="Present" value={s.present} tone={TONE.success} />
                    <StatCard label="Half day" value={s.half} tone={TONE.warning} />
                    <StatCard label="Absent" value={s.absent} tone={TONE.danger} />
                    <StatCard label="Leave" value={s.leave} tone={TONE.info} />
                    <StatCard label="Not marked" value={s.not_marked} />
                </div>
            </section>
            {!d.can_mark && d.workers.length > 0 && <p className="text-[13px] text-(--cms-muted)">{d.workers[0].blocked_reason ?? 'Attendance can be viewed but not changed here.'}</p>}
            {d.workers.length === 0 ? (
                <EmptyPanel title="No workers on this project for this date">Assign labour to the project from the Labour Register below, or choose another date. Workers who have not joined yet, or whose assignment has ended, are not listed.</EmptyPanel>
            ) : (
                <>
                    {d.workers.length > 8 && <input type="search" aria-label="Search workers" placeholder="Search worker or category" value={search} onChange={(e) => setSearch(e.target.value)} className="cms-field-control w-full max-w-sm bg-transparent px-3 py-2 text-[13px]" />}
                    <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
                        {list.map((w) => {
                            const st = statusOf(pending[w.assignment_id] ?? w.status);
                            return (
                                <li key={w.assignment_id} className="cms-panel flex flex-col gap-3 p-3">
                                    <div className="flex items-start gap-3">
                                        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-(--cms-selection) text-xs font-bold text-(--cms-ink)">{initials(w.name)}</span>
                                        <div className="min-w-0 flex-1">
                                            <p className="break-words text-sm font-bold text-(--cms-ink)">{w.name}</p>
                                            <p className="text-xs text-(--cms-muted)">{w.category_name ?? 'No category'}{w.phases.length > 0 ? ` · ${w.phases.join(', ')}` : ''}</p>
                                            {w.earned !== undefined && w.earned !== null && <p className="text-xs text-(--cms-muted)">Earned {inr(w.earned)} at {inr(w.daily_wage)}/day</p>}
                                            {w.daily_wage !== undefined && w.earned === null && w.daily_wage !== null && <p className="text-xs text-(--cms-muted)">{inr(w.daily_wage)}/day</p>}
                                        </div>
                                        <Badge tone={st ? st.tone : 'neutral'}>{pending[w.assignment_id] ? 'Saving…' : st ? st.label : 'Not marked'}</Badge>
                                    </div>
                                    <StatusButtons worker={w} pending={pending[w.assignment_id]} onMark={mark} />
                                    {w.blocked_reason && d.can_mark && <p className="text-xs text-(--cms-muted)">{w.blocked_reason}</p>}
                                </li>
                            );
                        })}
                    </ul>
                    {list.length === 0 && <p className="text-[13px] text-(--cms-muted)">No worker matches “{search}”.</p>}
                </>
            )}
            <p className="text-xs text-(--cms-muted)">P Present · ½ Half Day · A Absent · L Leave. Marking saves immediately. Not Marked workers are not counted as absent. Attendance does not create a payment; wages are paid from the project's Employees tab.</p>
        </div>
    );
};

export default DailyAttendance;
