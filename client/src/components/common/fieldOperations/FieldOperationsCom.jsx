import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FiChevronLeft, FiChevronRight, FiPlus, FiTag } from 'react-icons/fi';
import Button from '../Button';
import { PersonaLine, PersonaSuffix } from '../RolePersona';
import { useRole, useRolePath } from '../roleContext';
import { useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { useResource } from '../projects/projectHooks';
import { EmptyPanel, ErrorNotice, SelectField } from '../projects/projectUi';
import AttendanceRecords from './AttendanceRecords';
import DailyAttendance from './DailyAttendance';
import { AddLabourDialog, CategoriesDialog, EditLabourDialog } from './FieldDialogs';
import LabourRegister from './LabourRegister';
import { addDays, fieldApi } from './fieldApi';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';

// Field Operations — Daily Attendance. Everything here is read from and written to the same labour records as the project
// Employees tab. The selected project and date live in the URL, so they survive a refresh and a visit to the project.
const FieldOperationsCom = () => {
    useLanguage();
    const { can } = usePermissions();
    const { capabilities } = useRole();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const [params, setParams] = useSearchParams();
    const { toast, notify } = useLeadToast();
    const [dialog, setDialog] = useState(null);
    const [dailyV, setDailyV] = useState(0);
    const [recordsV, setRecordsV] = useState(0);
    const meta = useResource((signal) => fieldApi.projects(signal), []);
    const cats = useResource((signal) => fieldApi.categories(signal), [recordsV]);
    const today = meta.data?.today;
    const projects = meta.data?.projects ?? [];
    const wanted = Number(params.get('project'));
    const projectId = projects.some((p) => p.id === wanted) ? wanted : projects[0]?.id;
    const project = projects.find((p) => p.id === projectId);
    const date = params.get('date') && params.get('date') <= today ? params.get('date') : today;
    const update = (patch) => { const next = new URLSearchParams(params); Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k))); setParams(next, { replace: true }); };
    const changed = (message) => { if (message) notify(message); setDailyV((n) => n + 1); setRecordsV((n) => n + 1); setDialog(null); };
    const categories = cats.data?.categories ?? [];

    return (
        <div className="cms-page flex w-full flex-col gap-5">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
                <div>
                    <p className="mb-1 text-xs font-medium text-(--cms-muted)">{tr('fieldOperations:FieldOperationsCom.fieldOperations')}<PersonaSuffix /></p>
                    <h1 className="text-(--cms-ink)">{tr('fieldOperations:FieldOperationsCom.dailyAttendance')}</h1>
                    <PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    {capabilities.fieldCategories && <Button text={tr('common:shared.categories')} variant="secondary" icon={FiTag} onClick={() => setDialog({ type: 'categories' })} />}
                    {(meta.data?.can_manage && can('labour.manage')) && <Button text={tr('common:shared.addLabour')} icon={FiPlus} onClick={() => setDialog({ type: 'add' })} />}
                </div>
            </div>

            {meta.error ? <ErrorNotice message={meta.error} onRetry={meta.reload} /> : meta.loading && !meta.data ? <div className="cms-panel h-24 animate-pulse" aria-busy="true" /> : projects.length === 0 ? (
                <EmptyPanel title={tr('fieldOperations:FieldOperationsCom.noProjectsAvailable')}>{tr('fieldOperations:FieldOperationsCom.thereAreNoProjectsYou')}</EmptyPanel>
            ) : (
                <>
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                        <div className="grid gap-3 sm:grid-cols-[minmax(0,18rem)_auto]">
                            <SelectField label={tr('common:shared.project')} value={String(projectId)} onChange={(v) => update({ project: v })} options={projects.map((p) => ({ value: String(p.id), label: p.name }))} />
                            <div className="flex flex-col gap-1.5">
                                <span className="text-xs font-semibold text-(--cms-ink-2)">{tr('fieldOperations:FieldOperationsCom.attendanceDate')}</span>
                                <div className="flex items-center gap-2">
                                    <button type="button" aria-label={tr('fieldOperations:FieldOperationsCom.previousDay')} className="cms-panel grid size-11 place-items-center" onClick={() => update({ date: addDays(date, -1) })}><FiChevronLeft size={16} className="rtl:-scale-x-100" /></button>
                                    <input type="date" aria-label={tr('fieldOperations:FieldOperationsCom.attendanceDate')} value={date} max={today} onChange={(e) => e.target.value && update({ date: e.target.value })} className="cms-field-control h-11 min-w-0 bg-transparent px-3 text-[13px]" />
                                    <button type="button" aria-label={tr('fieldOperations:FieldOperationsCom.nextDay')} disabled={date >= today} className="cms-panel grid size-11 place-items-center disabled:opacity-40" onClick={() => update({ date: addDays(date, 1) })}><FiChevronRight size={16} className="rtl:-scale-x-100" /></button>
                                    <Button text={tr('common:shared.today')} variant="secondary" onClick={() => update({ date: '' })} disabled={date === today} />
                                </div>
                            </div>
                        </div>
                        <button type="button" className="self-start text-xs font-semibold text-(--cms-muted) hover:text-primary lg:self-end" onClick={() => navigate(rolePath(`/projects/${projectId}`))}>{tr('fieldOperations:FieldOperationsCom.fullProjectView')}</button>
                    </div>

                    <DailyAttendance key={`${projectId}|${date}|${dailyV}`} projectId={projectId} date={date} version={dailyV} notify={notify} onChanged={() => setRecordsV((n) => n + 1)} />
                    <AttendanceRecords projectId={projectId} projectName={project?.name} refresh={recordsV} categories={categories} canWages={meta.data.can_see_wages} />
                    <LabourRegister projects={projects} categories={categories} refresh={recordsV} onEdit={(w) => setDialog({ type: 'edit', worker: w })} onAssign={(w) => setDialog({ type: 'assign', worker: w })} />
                </>
            )}

            {dialog?.type === 'categories' && <CategoriesDialog canManage={Boolean((meta.data?.can_manage && can('labour.manage')))} onClose={() => setDialog(null)} onChanged={() => setRecordsV((n) => n + 1)} />}
            {dialog?.type === 'add' && <AddLabourDialog today={today} projects={projects} categories={categories} defaultProjectId={projectId} onClose={() => setDialog(null)} onSaved={changed} />}
            {dialog?.type === 'assign' && <AddLabourDialog today={today} worker={dialog.worker} projects={projects} categories={categories} defaultProjectId={projectId} onClose={() => setDialog(null)} onSaved={changed} />}
            {dialog?.type === 'edit' && <EditLabourDialog worker={dialog.worker} categories={categories} onClose={() => setDialog(null)} onSaved={changed} />}
        </div>
    );
};

export default FieldOperationsCom;
