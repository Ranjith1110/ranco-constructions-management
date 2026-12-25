import { useState } from 'react';
import { FiEdit2, FiPlus, FiUsers } from 'react-icons/fi';
import Button from '../../Button';
import Input from '../../Input';
import { PHASE_STATUSES, healthClass, phaseStatusClass, phaseStatusLabel, trackingStatusLabel } from '../projectConstants';
import { formatDate, formatINR, formatPercent } from '../projectFormat';
import { projectApi } from '../projectApi';
import { messageOf } from '../projectHooks';
import { textareaClasses } from '../projectStyles';
import { CrewDialog } from './CrewDialog';
import { ConfirmDialog, Dialog, ProgressBar, SelectField } from '../projectUi';
import { tr, useLanguage } from '../../../../i18n';

const BLANK = { name: '', description: '', planned_start: '', planned_end: '', status: 'not_started', progress: '0', sequence_order: '' };

// Moving progress also moves the lifecycle status the way the server will: 100 completes, anything above 0 has started.
const progressStatus = (raw, status) => {
    const progress = Number(raw);
    if (raw === '' || !Number.isFinite(progress)) return {};
    if (progress >= 100) return { status: 'completed' };
    if (progress > 0 && (status === 'not_started' || status === 'completed')) return { status: 'in_progress' };
    return {};
};

const toValues = (phase) => (phase ? {
    name: phase.name, description: phase.description ?? '', planned_start: phase.planned_start ?? '', planned_end: phase.planned_end ?? '',
    status: phase.status, progress: String(phase.progress), sequence_order: String(phase.sequence_order),
} : BLANK);

const PhaseDialog = ({ projectId, phase, phaseCount, onClose, onSaved, notify }) => {
    useLanguage();
    const editing = Boolean(phase);
    const [values, setValues] = useState(() => toValues(phase));
    const [errors, setErrors] = useState({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [confirmDelete, setConfirmDelete] = useState(false);
    const set = (patch) => setValues((current) => ({ ...current, ...patch }));

    const submit = async (event) => {
        event.preventDefault();
        const next = {};
        const progress = values.progress === '' ? 0 : Number(values.progress);
        if (!values.name.trim()) next.name = tr('projects:ProjectPhasesCom.phaseNameIsRequired');
        if (!Number.isFinite(progress) || progress < 0 || progress > 100) next.progress = tr('projects:ProjectPhasesCom.progressMustBeBetween0');
        else if (Math.round(progress * 100) / 100 !== progress) next.progress = tr('projects:ProjectPhasesCom.useAtMostTwoDecimals');
        if (values.planned_start && values.planned_end && values.planned_end < values.planned_start) next.planned_end = tr('projects:ProjectPhasesCom.endCannotBeBeforeThe');
        if (values.status === 'not_started' && progress > 0) next.status = tr('projects:ProjectPhasesCom.aPhaseWithProgressHas');
        setErrors(next);
        if (Object.keys(next).length) return;
        const body = {
            name: values.name.trim(), description: values.description.trim() || null, planned_start: values.planned_start || null, planned_end: values.planned_end || null,
            status: values.status, progress, ...(values.sequence_order ? { sequence_order: Number(values.sequence_order) } : {}),
        };
        setBusy(true);
        setError('');
        try {
            if (editing) await projectApi.updatePhase(projectId, phase.id, { ...body, version: phase.version });
            else await projectApi.createPhase(projectId, body);
            notify(editing ? tr('projects:ProjectPhasesCom.phaseUpdated') : tr('projects:ProjectPhasesCom.phaseAdded'));
            onSaved();
        } catch (err) {
            setError(messageOf(err));
            setBusy(false);
        }
    };

    const remove = async () => {
        setBusy(true);
        setError('');
        try {
            await projectApi.removePhase(projectId, phase.id);
            notify(tr('projects:ProjectPhasesCom.phaseDeleted'));
            onSaved();
        } catch (err) {
            setError(messageOf(err));
            setBusy(false);
        }
    };

    if (confirmDelete) {
        return (
            <ConfirmDialog id="phase-delete-title" title={tr('projects:ProjectPhasesCom.deletePhase')} confirmText={tr('common:more.t9d01a59f')} busy={busy} error={error} onConfirm={remove} onCancel={() => setConfirmDelete(false)}>
                <p><strong>{phase.name}</strong> {tr('projects:ProjectPhasesCom.andItsProgressUpdatesWill')}</p>
            </ConfirmDialog>
        );
    }

    const positions = Array.from({ length: phaseCount + (editing ? 0 : 1) }, (_, i) => ({ value: String(i + 1), label: tr('projects:ProjectPhasesCom.position', { value: i + 1 }) }));
    return (
        <Dialog id="phase-dialog-title" title={editing ? tr('projects:ProjectPhasesCom.editPhase') : tr('projects:ProjectPhasesCom.addPhase')} wide onClose={busy ? () => {} : onClose} footer={(
            <>
                {editing && <Button text={tr('projects:ProjectPhasesCom.deletePhase')} variant="danger" onClick={() => setConfirmDelete(true)} disabled={busy} />}
                <span className="flex-1" />
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? tr('common:shared.saving') : editing ? tr('common:shared.saveChanges') : tr('projects:ProjectPhasesCom.addPhase')} variant="primary" type="submit" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                <Input label={tr('projects:ProjectPhasesCom.phaseName')} required name="name" value={values.name} maxLength={150} onChange={(e) => set({ name: e.target.value })} error={errors.name} />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label={tr('common:shared.plannedStart')} name="planned_start" type="date" value={values.planned_start} onChange={(e) => set({ planned_start: e.target.value })} />
                    <Input label={tr('common:shared.plannedEnd')} name="planned_end" type="date" value={values.planned_end} min={values.planned_start || undefined} onChange={(e) => set({ planned_end: e.target.value })} error={errors.planned_end} />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <SelectField label={tr('common:shared.status')} name="status" value={values.status} onChange={(status) => set({ status, ...(status === 'completed' ? { progress: '100' } : {}) })} options={PHASE_STATUSES} error={errors.status} />
                    <Input label={tr('projects:ProjectPhasesCom.progress')} name="progress" type="number" min="0" max="100" step="0.01" inputMode="decimal" value={values.progress} onChange={(e) => set({ progress: e.target.value, ...progressStatus(e.target.value, values.status) })} error={errors.progress} />
                    <SelectField label={tr('projects:ProjectPhasesCom.sequence')} name="sequence_order" value={values.sequence_order || (editing ? String(phase.sequence_order) : String(phaseCount + 1))} onChange={(sequence_order) => set({ sequence_order })} options={positions} />
                </div>
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">
                    {tr('common:shared.description')}
                    <textarea name="description" rows="2" maxLength={2000} value={values.description} onChange={(e) => set({ description: e.target.value })} className={`${textareaClasses} font-normal`} />
                </label>
                {editing && <p className="text-xs text-(--cms-muted)">{tr('projects:ProjectPhasesCom.changingProgressHereIsRecorded')}</p>}
                {error && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{error}</p>}
            </form>
        </Dialog>
    );
};

const CREW_PREVIEW = 3;
const initialsOf = (name) => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

/** Assigned crew of one phase: real names and labour categories (from the phase response), compact with an inline "+N more". */
const PhaseCrew = ({ phase, canTrack, onManage }) => {
    useLanguage();
    const [expanded, setExpanded] = useState(false);
    const members = phase.crew_members ?? [];
    const shown = expanded ? members : members.slice(0, CREW_PREVIEW);
    return (
        <div className="relative mt-4 flex flex-col gap-2 border-t border-(--cms-line) pt-4">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-(--cms-muted)"><FiUsers size={12} /> {tr('projects:ProjectPhasesCom.crew')} {tr('projects:msg.members', { count: members.length })}</p>
            {members.length === 0 ? (
                <p className="text-xs text-(--cms-muted)">{tr('projects:ProjectPhasesCom.noCrewAssigned')}</p>
            ) : (
                <ul className="flex flex-col gap-1.5" aria-label={tr('projects:ProjectPhasesCom.crew2', { name: phase.name })}>
                    {shown.map((m) => (
                        <li key={m.worker_id} className="flex items-center gap-2.5">
                            <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-(--cms-subtle) text-[10px] font-bold text-(--cms-ink-2)">{initialsOf(m.name)}</span>
                            <span className="min-w-0 leading-tight">
                                <span className="block truncate text-[13px] font-semibold text-(--cms-ink)" title={m.name}>{m.name}</span>
                                <span className="block truncate text-xs text-(--cms-muted)">{m.category ?? tr('common:shared.noCategory')}{m.worker_status === 'inactive' ? ' · Inactive' : ''}</span>
                            </span>
                        </li>
                    ))}
                </ul>
            )}
            {members.length > CREW_PREVIEW && (
                <button type="button" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)} className="self-start text-xs font-semibold text-(--cms-accent-text) hover:underline">
                    {expanded ? tr('projects:ProjectPhasesCom.showLess') : `+${members.length - CREW_PREVIEW} more`}
                </button>
            )}
            {(canTrack || members.length > 0) && (
                <div>
                    <button type="button" onClick={onManage} className="flex items-center gap-1.5 rounded border border-dashed border-(--cms-line-strong) bg-transparent px-3 py-1.5 text-xs font-medium text-(--cms-ink-2) hover:bg-(--cms-hover)">
                        {canTrack ? <><FiPlus size={12} /> {members.length ? tr('projects:ProjectPhasesCom.manageCrew') : tr('projects:ProjectPhasesCom.assignCrew')}</> : tr('projects:ProjectPhasesCom.viewCrew')}
                    </button>
                </div>
            )}
        </div>
    );
};

const ProjectPhasesCom = ({ project, phases, canManage, canTrack, onChanged, notify }) => {
    useLanguage();
    const [dialog, setDialog] = useState(null); // null | 'add' | phase
    const [crewPhase, setCrewPhase] = useState(null);

    return (
        <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between border-b border-(--cms-line) pb-4">
                <h3 className="text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectPhasesCom.phaseTimeline')} {tr('projects:msg.phases', { count: phases.length })}</h3>
                {canManage && <Button text={tr('projects:ProjectPhasesCom.addPhase')} variant="primary" icon={FiPlus} onClick={() => setDialog('add')} />}
            </div>

            {phases.length === 0 && (
                <div className="cms-panel flex flex-col items-center gap-2 px-4 py-10 text-center">
                    <h3 className="text-sm font-semibold text-(--cms-ink)">{tr('projects:ProjectPhasesCom.noProjectPhasesYet')}</h3>
                    <p className="max-w-sm text-[13px] text-(--cms-muted)">{tr('projects:ProjectPhasesCom.createYourFirstPhaseTo')}</p>
                </div>
            )}

            <div className="flex w-full overflow-x-auto pb-8 custom-scrollbar">
                <ol className="flex min-w-max gap-4 px-2 pt-2">
                    {phases.map((phase, index) => (
                        <li key={phase.id} className="relative flex w-72 shrink-0 flex-col gap-2">
                            {index !== phases.length - 1 && <div className="absolute start-10 top-4 -z-10 h-[2px] w-[calc(100%+2rem)] bg-(--cms-line) dark:bg-white/10" />}
                            <div className={`flex h-8 w-8 items-center justify-center rounded text-xs font-bold shadow-sm ${phase.status === 'not_started' ? 'bg-(--cms-line) text-(--cms-muted) dark:bg-(--cms-hover) dark:text-(--cms-muted)' : 'bg-primary text-(--cms-on-primary)'}`}>{phase.sequence_order}</div>
                            <div className="cms-panel mt-2 flex flex-col p-3">
                                <h4 className="flex items-center gap-2 break-words text-lg font-bold text-(--cms-ink)">
                                    {phase.name}
                                    {canManage && <button type="button" aria-label={tr('common:shared.edit2', { name: phase.name })} onClick={() => setDialog(phase)} className="text-(--cms-muted) transition-colors hover:text-primary"><FiEdit2 size={14} /></button>}
                                </h4>
                                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                                    <span className={phaseStatusClass(phase.status)}>{phaseStatusLabel(phase.status)}</span>
                                    {phase.health && phase.health !== 'on_track' && phase.status !== 'completed' && <span className={healthClass(phase.health)}>{trackingStatusLabel(phase.health)}</span>}
                                </div>
                                <p className="mt-2 text-xs font-medium text-(--cms-muted)">{formatDate(phase.planned_start)} → {formatDate(phase.planned_end)}</p>
                                {phase.approved_variation_count > 0 && <p className="mt-2"><span className="cms-badge" data-tone="warning" title={tr('projects:ProjectPhasesCom.approvedChangeOrdersLinkedTo')}>{tr('projects:msg.variations', { count: phase.approved_variation_count })} · {phase.approved_variation_amount > 0 ? '+' : phase.approved_variation_amount < 0 ? '−' : ''}{formatINR(Math.abs(phase.approved_variation_amount))}</span></p>}
                                {phase.description && <p className="mt-2 break-words text-xs text-(--cms-ink-2)">{phase.description}</p>}
                                <div className="mt-4 flex items-center gap-3">
                                    <ProgressBar value={phase.progress} label={tr('projects:ProjectPhasesCom.progress2', { name: phase.name })} />
                                    <span className="text-xs font-bold tabular-nums text-(--cms-muted)">{formatPercent(phase.progress)}</span>
                                </div>
                                <PhaseCrew phase={phase} canTrack={Boolean(canTrack)} onManage={() => setCrewPhase(phase)} />
                            </div>
                        </li>
                    ))}
                </ol>
            </div>

            {dialog && (
                <PhaseDialog
                    projectId={project.id}
                    phase={dialog === 'add' ? null : dialog}
                    phaseCount={phases.length}
                    notify={notify}
                    onClose={() => setDialog(null)}
                    onSaved={() => { setDialog(null); onChanged(); }}
                />
            )}
            {crewPhase && <CrewDialog projectId={project.id} phase={crewPhase} canEdit={Boolean(canTrack)} onClose={() => setCrewPhase(null)} onChanged={onChanged} notify={notify} />}
        </div>
    );
};

export default ProjectPhasesCom;
