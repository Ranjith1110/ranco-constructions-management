import { useState } from 'react';
import { FiDollarSign, FiEdit2, FiPlus, FiSearch } from 'react-icons/fi';
import Button from '../../Button';
import Input from '../../Input';
import { useDebounced } from '../../leads/leadHooks';
import { businessDate } from '../../leads/leadFormat';
import { formatDate, formatINR } from '../projectFormat';
import { projectApi } from '../projectApi';
import { messageOf, useResource } from '../projectHooks';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect, StatCard } from '../projectUi';
import { BulkPayDialog, LabourFormDialog, PayDialog } from './LabourDialogs';
import { LabourPaymentHistory } from './LabourPaymentHistory';
import { tr, useLanguage } from '../../../../i18n';
import { activeLocale } from '../../../../i18n/format';
import { tv } from '../../../../i18n/values';

const MARKS = [['present', 'P', 'Present'], ['half', '½', 'Half day'], ['absent', 'A', 'Absent'], ['leave', 'L', 'Leave']];
const TONE = { present: 'success', half: 'warning', absent: 'danger', leave: 'info' };
const SHORT = { present: 'P', half: '½', absent: 'A', leave: 'L' };
const weekday = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString(activeLocale('en-IN'), { weekday: 'short', timeZone: 'UTC' });
const dayNum = (d) => d.slice(8);

const markClasses = (active) => `flex h-8 w-8 items-center justify-center rounded-lg border text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${active ? 'cms-badge' : 'border-(--cms-line) bg-transparent text-(--cms-ink-2) hover:bg-(--cms-hover)'}`;

const AttendanceSection = ({ projectId, canMark, notify, version, onMarked }) => {
    useLanguage();
    const [saving, setSaving] = useState(false);
    const { data, error, loading, reload } = useResource((signal) => projectApi.attendance(projectId, signal), [projectId, version]);
    const mark = async (assignmentId, date, status) => {
        if (saving) return;
        setSaving(true);
        try {
            await projectApi.markAttendance(projectId, [{ assignment_id: assignmentId, work_date: date, status }]);
            onMarked();
        } catch (e) { notify(messageOf(e), 'error'); } finally { setSaving(false); }
    };
    if (error) return <ErrorNotice message={error} onRetry={reload} />;
    if (loading || !data) return <p className="text-[13px] text-(--cms-muted)" role="status">{tr('projects:ProjectEmployeesCom.loadingAttendance')}</p>;
    const { today, days, workers, summary } = data;
    return (
        <section className="flex flex-col gap-4 rounded-xl border border-(--cms-line) bg-(--cms-surface) p-4" aria-label={tr('common:shared.attendance')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-(--cms-ink)">{tr('projects:ProjectEmployeesCom.todaysAttendance', { today: formatDate(today) })}</h3>
                <p className="flex flex-wrap gap-2 text-xs text-(--cms-muted)">
                    <Badge tone="success">{tr('projects:ProjectEmployeesCom.present', { present: summary.present })}</Badge><Badge tone="warning">{tr('projects:ProjectEmployeesCom.half', { half: summary.half })}</Badge><Badge tone="danger">{tr('projects:ProjectEmployeesCom.absent', { absent: summary.absent })}</Badge><Badge tone="info">{tr('projects:ProjectEmployeesCom.leave', { leave: summary.leave })}</Badge><Badge>{tr('projects:ProjectEmployeesCom.unmarked', { unmarked: summary.unmarked })}</Badge>
                </p>
            </div>
            {workers.length === 0 ? <p className="text-[13px] text-(--cms-muted)">{tr('projects:ProjectEmployeesCom.noActiveLabourYetAdd')}</p> : (
                <>
                    <ul className="flex flex-col gap-2">
                        {workers.filter((w) => w.can_mark_new).map((w) => (
                            <li key={w.assignment_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-(--cms-line) px-3 py-2">
                                <span className="min-w-0"><span className="block truncate text-[13px] font-semibold text-(--cms-ink)">{w.name}</span><span className="block text-xs text-(--cms-muted)">{w.category_name ?? tr('common:shared.noCategory')}</span></span>
                                <span className="flex gap-1.5" role="group" aria-label={tr('projects:ProjectEmployeesCom.attendanceFor', { name: w.name })}>
                                    {MARKS.map(([status, short, label]) => (
                                        <button key={status} type="button" title={label} aria-label={`${label} - ${w.name}`} aria-pressed={w.marks[today] === status} disabled={!canMark || saving} data-tone={TONE[status]} onClick={() => mark(w.assignment_id, today, status)} className={markClasses(w.marks[today] === status)}>{short}</button>
                                    ))}
                                </span>
                            </li>
                        ))}
                    </ul>
                    <div>
                        <h4 className="mb-2 text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectEmployeesCom.last7Days')}</h4>
                        <div className="custom-scrollbar overflow-x-auto">
                            <table className="w-full min-w-[34rem] text-start text-xs">
                                <thead><tr className="text-(--cms-muted)"><th className="py-1.5 pe-3 font-semibold">{tr('common:shared.name')}</th>{days.map((d) => <th key={d} className="px-1 py-1.5 text-center font-semibold">{weekday(d)}<span className="block font-normal">{dayNum(d)}</span></th>)}</tr></thead>
                                <tbody>
                                    {workers.map((w) => (
                                        <tr key={w.assignment_id} className="border-t border-(--cms-line)">
                                            <td className="max-w-[10rem] truncate py-1.5 pe-3 font-medium text-(--cms-ink)">{w.name}</td>
                                            {days.map((d) => (
                                                <td key={d} className="px-1 py-1.5 text-center">
                                                    {w.marks[d] ? <span className="cms-badge" data-tone={TONE[w.marks[d]]} aria-label={w.marks[d]}>{SHORT[w.marks[d]]}</span> : <span className="text-(--cms-muted)" aria-label={w.markable[d] ? tr('common:more.t7e94b652') : tr('common:more.tb4d1e1bd')}>{w.markable[d] ? '·' : '–'}</span>}
                                                </td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </>
            )}
        </section>
    );
};

const CostReport = ({ projectId, version }) => {
    useLanguage();
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const { data, error, loading, reload } = useResource((signal) => projectApi.labourCost(projectId, { from, to }, signal), [projectId, from, to, version]);
    return (
        <section className="flex flex-col gap-3 rounded-xl border border-(--cms-line) bg-(--cms-surface) p-4" aria-label={tr('projects:ProjectEmployeesCom.labourCostReport')}>
            <div className="flex flex-wrap items-end justify-between gap-3">
                <h3 className="text-sm font-semibold text-(--cms-ink)">{tr('projects:ProjectEmployeesCom.labourCostReport')}</h3>
                <div className="flex flex-wrap gap-3">
                    <Input label={tr('common:shared.from')} type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
                    <Input label={tr('common:shared.to')} type="date" value={to} min={from || undefined} max={businessDate()} onChange={(e) => setTo(e.target.value)} />
                </div>
            </div>
            {error ? <ErrorNotice message={error} onRetry={reload} /> : loading || !data ? <p className="text-[13px] text-(--cms-muted)" role="status">{tr('common:shared.loading')}</p> : (
                <>
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                        <StatCard label={tr('common:shared.earned')} value={formatINR(data.totals.earned)} />
                        <StatCard label={tr('common:shared.paid')} value={formatINR(data.totals.paid)} />
                        <StatCard label={tr('common:shared.due')} value={formatINR(data.totals.due)} />
                        <StatCard label={tr('common:shared.advance')} value={formatINR(data.totals.advance)} />
                    </div>
                    {data.rows.length === 0 ? <p className="text-[13px] text-(--cms-muted)">{tr('projects:ProjectEmployeesCom.noLabourRecorded')}</p> : (
                        <div className="custom-scrollbar overflow-x-auto">
                            <table className="w-full min-w-[44rem] text-start text-xs">
                                <thead><tr className="text-(--cms-muted)">{['Name', 'Full', 'Half', 'Absent', 'Leave', 'Payable days', 'Earned', 'Paid', 'Due', 'Advance'].map((h, i) => <th key={h} className={`py-1.5 font-semibold ${i ? 'px-2 text-end' : 'pe-3'}`}>{tv(h)}</th>)}</tr></thead>
                                <tbody>
                                    {data.rows.map((r) => (
                                        <tr key={r.assignment_id} className="border-t border-(--cms-line) tabular-nums">
                                            <td className="max-w-[10rem] truncate py-1.5 pe-3 font-medium text-(--cms-ink)">{r.name}</td>
                                            <td className="px-2 text-end">{r.full_days}</td><td className="px-2 text-end">{r.half_days}</td><td className="px-2 text-end">{r.absent_days}</td><td className="px-2 text-end">{r.leave_days}</td>
                                            <td className="px-2 text-end">{r.payable_days}</td><td className="px-2 text-end">{formatINR(r.earned)}</td><td className="px-2 text-end">{formatINR(r.paid)}</td>
                                            <td className="px-2 text-end">{formatINR(r.due)}</td><td className="px-2 text-end">{formatINR(r.advance)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </>
            )}
        </section>
    );
};

const STATUS_TONE = { active: 'success', inactive: 'neutral', ended: 'warning' };

const ProjectEmployeesCom = ({ project, caps, canManage, notify }) => {
    useLanguage();
    const projectId = project.id;
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('');
    const q = useDebounced(search, 300);
    const [version, setVersion] = useState(0);
    const [dialog, setDialog] = useState(null);
    const [extraCategories, setExtraCategories] = useState([]);
    const { data, error, loading, reload } = useResource((signal) => projectApi.labour(projectId, { search: q, status }, signal), [projectId, q, status, version]);
    const refreshAll = () => { setDialog(null); setVersion((n) => n + 1); };
    const showWages = Boolean(data?.can_see_wages);
    const categories = [...(data?.categories ?? []), ...extraCategories.filter((c) => !(data?.categories ?? []).some((x) => x.id === c.id))];
    const owing = (data?.workers ?? []).filter((w) => w.due > 0);

    return (
        <div className="flex flex-col gap-4">
            <AttendanceSection projectId={projectId} canMark={caps.can_track} notify={notify} version={version} onMarked={() => setVersion((n) => n + 1)} />

            <section className="flex flex-col gap-3 rounded-xl border border-(--cms-line) bg-(--cms-surface) p-4" aria-label={tr('projects:ProjectEmployeesCom.labourRegister')}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-sm font-semibold text-(--cms-ink)">{tr('projects:ProjectEmployeesCom.labourRegister')}</h3>
                    <div className="flex flex-wrap gap-2">
                        {caps.can_pay && owing.length > 0 && <Button text={tr('projects:ProjectEmployeesCom.settleDues')} variant="secondary" onClick={() => setDialog({ kind: 'bulk' })} />}
                        {canManage && <Button text={tr('common:shared.addLabour')} variant="primary" icon={FiPlus} onClick={() => setDialog({ kind: 'form', editing: null })} />}
                    </div>
                </div>
                <div className="flex flex-wrap gap-3">
                    <div className="cms-field-control relative min-w-[12rem] flex-1 ps-9">
                        <FiSearch size={14} className="pointer-events-none absolute start-3 text-(--cms-muted)" />
                        <input aria-label={tr('projects:ProjectEmployeesCom.searchLabour')} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('projects:ProjectEmployeesCom.searchNamePhoneOrCategory')} className="w-full bg-transparent text-[13px] text-(--cms-ink-2) outline-none" />
                    </div>
                    <FilterSelect ariaLabel={tr('common:more.tf43653d7')} value={status} onChange={setStatus} className="w-40" options={[{ value: '', label: tr('projects:ProjectEmployeesCom.allStatus') }, { value: 'active', label: tr('common:shared.active') }, { value: 'inactive', label: tr('projects:ProjectEmployeesCom.inactiveEnded') }]} />
                </div>
                {error ? <ErrorNotice message={error} onRetry={reload} /> : loading || !data ? <p className="text-[13px] text-(--cms-muted)" role="status">{tr('projects:ProjectEmployeesCom.loadingLabour')}</p> : data.workers.length === 0 ? (
                    <EmptyPanel title={q || status ? tr('projects:ProjectEmployeesCom.noLabourMatches') : tr('projects:ProjectEmployeesCom.noLabourAddedYet')}>{q || status ? tr('projects:ProjectEmployeesCom.tryADifferentSearchOr') : canManage ? tr('projects:ProjectEmployeesCom.addTheFirstLabourerTo') : tr('projects:ProjectEmployeesCom.labourAddedToThisProject')}</EmptyPanel>
                ) : (
                    <ul className="flex flex-col gap-2">
                        {data.workers.map((w) => (
                            <li key={w.id} className="flex flex-col gap-3 rounded-lg border border-(--cms-line) p-3">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-(--cms-ink)"><span className="break-words">{w.name}</span><Badge tone={STATUS_TONE[w.status]}>{w.status === 'active' ? tr('common:shared.active') : w.status === 'ended' ? tr('projects:ProjectEmployeesCom.ended') : tr('common:shared.inactive')}</Badge></p>
                                        <p className="text-xs text-(--cms-muted)">{w.category_name ?? tr('common:shared.noCategory')}{w.phone ? ` · ${w.phone}` : ''} · {tr('projects:msg.joined', { date: formatDate(w.joining_date) })}{w.end_date ? ` · ${tr('projects:msg.ended', { date: formatDate(w.end_date) })}` : ''}</p>
                                    </div>
                                    <div className="flex gap-2">
                                        {canManage && <Button text={tr('common:shared.edit')} variant="secondary" icon={FiEdit2} onClick={() => setDialog({ kind: 'form', editing: w })} />}
                                        {caps.can_pay && <Button text={tr('projects:ProjectEmployeesCom.pay')} variant="primary" icon={FiDollarSign} onClick={() => setDialog({ kind: 'pay', worker: w })} />}
                                    </div>
                                </div>
                                {showWages && (
                                    <dl className="grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-5">
                                        <div><dt className="text-(--cms-muted)">{tr('projects:ProjectEmployeesCom.dailyWage')}</dt><dd className="font-semibold tabular-nums">{w.daily_wage == null ? '—' : formatINR(w.daily_wage)}</dd></div>
                                        <div><dt className="text-(--cms-muted)">{tr('common:shared.earned')}</dt><dd className="font-semibold tabular-nums">{formatINR(w.earned_total)}</dd></div>
                                        <div><dt className="text-(--cms-muted)">{tr('common:shared.paid')}</dt><dd className="font-semibold tabular-nums">{formatINR(w.paid_total)}</dd></div>
                                        <div><dt className="text-(--cms-muted)">{tr('common:shared.due')}</dt><dd className="font-semibold tabular-nums">{formatINR(w.due)}</dd></div>
                                        <div><dt className="text-(--cms-muted)">{tr('common:shared.advance')}</dt><dd className="font-semibold tabular-nums">{formatINR(w.advance)}</dd></div>
                                    </dl>
                                )}
                                {caps.can_view_finance && <LabourPaymentHistory projectId={projectId} worker={w} version={version} />}
                            </li>
                        ))}
                    </ul>
                )}
            </section>

            {caps.can_view_finance && <CostReport projectId={projectId} version={version} />}

            {dialog?.kind === 'form' && <LabourFormDialog projectId={projectId} editing={dialog.editing} categories={categories} onCategoryAdded={(c) => setExtraCategories((cur) => [...cur, c])} onClose={() => setDialog(null)} onSaved={refreshAll} notify={notify} />}
            {dialog?.kind === 'pay' && <PayDialog projectId={projectId} worker={dialog.worker} onClose={() => setDialog(null)} onSaved={refreshAll} notify={notify} />}
            {dialog?.kind === 'bulk' && <BulkPayDialog projectId={projectId} workers={data.workers} onClose={() => setDialog(null)} onSaved={refreshAll} notify={notify} />}
        </div>
    );
};

export default ProjectEmployeesCom;
