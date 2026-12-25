import { useRef, useState } from 'react';
import Button from '../Button';
import Input from '../Input';
import { newRequestKey } from '../leads/leadHooks';
import { useResource, useSubmit } from '../projects/projectHooks';
import { projectApi } from '../projects/projectApi';
import { Dialog, ErrorNotice, FormError, SelectField } from '../projects/projectUi';
import { textareaClasses } from '../projects/projectStyles';
import { estimateApi } from './estimateApi';
import { INR, WORK_TYPES } from './estimateFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const Area = ({ label, value, onChange, rows = 2 }) => {
    useLanguage();
    return (
    <label className="text-xs font-semibold text-(--cms-ink-2)">{tv(label)}<textarea rows={rows} className={`${textareaClasses} mt-1.5 font-normal`} value={value ?? ''} onChange={(e) => onChange(e.target.value)} maxLength={4000} /></label>
);
};

/** Add / edit one BOQ item. The server computes amounts; the line preview below only mirrors Quantity x Rate. */
export const ItemDialog = ({ estimateId, item, scopeId, units, canCost, onClose, onSaved }) => {
    useLanguage();
    const [f, setF] = useState({ item_code: item?.item_code ?? '', description: item?.description ?? '', specification: item?.specification ?? '', unit: item?.unit ?? units[0], quantity: item?.needs_quantity ? '' : item?.quantity ?? '', selling_rate: item?.needs_selling ? '' : item?.selling_rate ?? '', cost_rate: item?.needs_cost ? '' : item?.cost_rate ?? '', work_type: item?.work_type ?? '', covers_codes: item?.covers_codes ?? '', tax_rate: item?.tax_rate ?? '' });
    const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target ? e.target.value : e }));
    const { busy, error, run } = useSubmit(onClose);
    const save = () => run(async () => {
        const body = { ...f, tax_rate: Number(f.tax_rate) || 0 };
        // An untouched "needs pricing" field stays unconfirmed; a typed value (even 0) confirms it.
        ['quantity', 'selling_rate', 'cost_rate'].forEach((k) => { if (f[k] === '') { if (item) delete body[k]; else body[k] = 0; } else body[k] = Number(f[k]); });
        if (!canCost) delete body.cost_rate;
        if (!body.work_type) body.work_type = null;
        if (!body.covers_codes) body.covers_codes = null;
        if (item) await estimateApi.updateItem(estimateId, item.id, body); else await estimateApi.createItem(estimateId, { ...body, scope_id: scopeId });
        onSaved();
    });
    return (
        <Dialog id="boq-item" title={item ? tr('estimates:BoqDialogs.editBoqItem') : tr('estimates:BoqDialogs.addBoqItem')} wide onClose={onClose} footer={(<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? tr('common:shared.saving') : tr('estimates:BoqDialogs.saveItem')} onClick={save} disabled={busy} /></>)}>
            <div className="grid gap-3 sm:grid-cols-3">
                <Input label={tr('estimates:BoqDialogs.itemCode')} value={f.item_code} onChange={set('item_code')} maxLength={40} />
                <div className="sm:col-span-2"><Input label={tr('common:shared.description')} required value={f.description} onChange={set('description')} maxLength={500} /></div>
                <SelectField label={tr('common:shared.unit')} required value={f.unit} onChange={set('unit')} options={units.map((u) => ({ value: u, label: u }))} />
                <Input label={tr('common:shared.quantity')} required type="number" min="0" step="0.001" value={f.quantity} onChange={set('quantity')} />
                <Input label={tr('estimates:BoqDialogs.sellingRate')} required type="number" min="0" step="0.01" value={f.selling_rate} onChange={set('selling_rate')} />
                {canCost && <Input label={tr('estimates:BoqDialogs.internalCostRate')} type="number" min="0" step="0.01" value={f.cost_rate} onChange={set('cost_rate')} helperText={tr('common:more.t357bebd2')} />}
                <Input label={tr('common:shared.tax')} type="number" min="0" max="100" step="0.01" value={f.tax_rate} onChange={set('tax_rate')} />
            </div>
            <Area label={tr('estimates:BoqDialogs.specification')} value={f.specification} onChange={set('specification')} />
            <div className="grid gap-3 sm:grid-cols-2">
                <SelectField label={tr('estimates:BoqDialogs.workType')} value={f.work_type} onChange={set('work_type')} placeholder={tr('common:shared.notSpecified')} options={WORK_TYPES} />
                {f.work_type === 'supply_install' && <Input label={tr('estimates:BoqDialogs.materialItemsItAlreadyIncludes')} value={f.covers_codes} onChange={set('covers_codes')} maxLength={500} helperText={tr('common:more.t2fafd815')} />}
            </div>
            <p className="text-[13px] text-(--cms-muted)">{tr('estimates:BoqDialogs.sellingAmountTheServerCalculates', { value: INR((Number(f.quantity) || 0) * (Number(f.selling_rate) || 0)) })}</p>
            <FormError message={error} />
        </Dialog>
    );
};

export const GroupDialog = ({ estimateId, group, onClose, onSaved }) => {
    useLanguage();
    const [name, setName] = useState(group?.name ?? '');
    const { busy, error, run } = useSubmit(onClose);
    const save = () => run(async () => { if (group) await estimateApi.updateGroup(estimateId, group.id, { name }); else await estimateApi.createGroup(estimateId, { name }); onSaved(); });
    return (
        <Dialog id="boq-group" title={group ? tr('estimates:BoqDialogs.renameGroup') : tr('estimates:BoqDialogs.addBoqGroup')} onClose={onClose} footer={(<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? tr('common:shared.saving') : tr('common:shared.save')} onClick={save} disabled={busy || !name.trim()} /></>)}>
            <Input label={tr('estimates:BoqDialogs.groupName')} required value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('estimates:BoqDialogs.engineeringProcurementConstruction')} maxLength={150} />
            <FormError message={error} />
        </Dialog>
    );
};

/** Scope of Work: title, description, specifications, inclusions, exclusions, assumptions, notes, and the optional project phase link. */
export const ScopeDialog = ({ estimateId, scope, groupId, linkedProject, phaseOnly, onClose, onSaved }) => {
    useLanguage();
    const phases = useResource((signal) => (linkedProject ? projectApi.phases(linkedProject, signal) : Promise.resolve({ phases: [] })), [linkedProject]);
    const [f, setF] = useState({ title: scope?.title ?? '', description: scope?.description ?? '', specifications: scope?.specifications ?? '', inclusions: scope?.inclusions ?? '', exclusions: scope?.exclusions ?? '', assumptions: scope?.assumptions ?? '', notes: scope?.notes ?? '', phase_id: scope?.phase_id ? String(scope.phase_id) : '' });
    const set = (k) => (v) => setF((c) => ({ ...c, [k]: v }));
    const { busy, error, run } = useSubmit(onClose);
    const save = () => run(async () => {
        if (phaseOnly) await estimateApi.updateScope(estimateId, scope.id, { phase_id: f.phase_id ? Number(f.phase_id) : null });
        else if (scope) await estimateApi.updateScope(estimateId, scope.id, { ...f, phase_id: linkedProject ? (f.phase_id ? Number(f.phase_id) : null) : undefined });
        else await estimateApi.createScope(estimateId, { ...f, group_id: groupId, phase_id: undefined });
        onSaved();
    });
    return (
        <Dialog id="boq-scope" title={scope ? (phaseOnly ? tr('estimates:BoqDialogs.linkScopeToAPhase') : tr('estimates:BoqDialogs.editScopeOfWork')) : tr('estimates:BoqDialogs.addScopeOfWork')} wide onClose={onClose} footer={(<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? tr('common:shared.saving') : tr('estimates:BoqDialogs.saveScope')} onClick={save} disabled={busy} /></>)}>
            {phases.error && <ErrorNotice message={phases.error} onRetry={phases.reload} />}
            {!phaseOnly && <>
                <Input label={tr('estimates:BoqDialogs.scopeTitle')} required value={f.title} onChange={(e) => set('title')(e.target.value)} maxLength={200} />
                <Area label={tr('common:shared.description')} value={f.description} onChange={set('description')} />
                <Area label={tr('estimates:BoqDialogs.specifications')} value={f.specifications} onChange={set('specifications')} />
                <div className="grid gap-3 sm:grid-cols-2"><Area label={tr('estimates:BoqDialogs.inclusions')} value={f.inclusions} onChange={set('inclusions')} /><Area label={tr('estimates:BoqDialogs.exclusions')} value={f.exclusions} onChange={set('exclusions')} /></div>
                <Area label={tr('estimates:BoqDialogs.assumptions')} value={f.assumptions} onChange={set('assumptions')} />
                <Area label={tr('estimates:BoqDialogs.internalNotes')} value={f.notes} onChange={set('notes')} />
            </>}
            {scope && linkedProject && <SelectField label={tr('estimates:BoqDialogs.linkedProjectPhase')} value={f.phase_id} onChange={set('phase_id')} placeholder={tr('estimates:BoqDialogs.notLinked')} options={(phases.data?.phases ?? []).map((p) => ({ value: String(p.id), label: p.name }))} />}
            <FormError message={error} />
        </Dialog>
    );
};

/** Propose a revision to a frozen item: previous values are shown, the new values are entered, a reason is mandatory. */
export const RevisionDialog = ({ estimateId, item, canCost, onClose, onSaved }) => {
    useLanguage();
    const key = useRef(newRequestKey());
    const [f, setF] = useState({ quantity: String(item.quantity), selling_rate: String(item.selling_rate), cost_rate: String(item.cost_rate ?? ''), reason: '' });
    const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target.value }));
    const { busy, error, run } = useSubmit(onClose);
    const save = () => run(async () => { await estimateApi.proposeRevision(estimateId, { item_id: item.id, quantity: Number(f.quantity), selling_rate: Number(f.selling_rate), ...(canCost ? { cost_rate: Number(f.cost_rate) } : {}), reason: f.reason }, key.current); onSaved(); });
    const dq = Number(f.quantity) - item.quantity;
    const dc = Number(f.quantity) * Number(f.selling_rate) - item.quantity * item.selling_rate;
    return (
        <Dialog id="boq-revision" title={tr('estimates:BoqDialogs.proposeRevision', { description: item.description })} onClose={onClose} footer={(<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? tr('common:shared.submitting') : tr('estimates:BoqDialogs.proposeRevision2')} onClick={save} disabled={busy || !f.reason.trim()} /></>)}>
            <p className="text-[13px] text-(--cms-muted)">{tr('estimates:msg.baselineCurrent', { baseline: `${item.baseline_quantity ?? item.quantity} × ${INR(item.baseline_selling_rate ?? item.selling_rate)}`, current: `${item.quantity} × ${INR(item.selling_rate)}` })}</p>
            <div className="grid gap-3 sm:grid-cols-3">
                <Input label={tr('estimates:BoqDialogs.proposedQuantity')} type="number" min="0" step="0.001" value={f.quantity} onChange={set('quantity')} />
                <Input label={tr('estimates:BoqDialogs.proposedSellingRate')} type="number" min="0" step="0.01" value={f.selling_rate} onChange={set('selling_rate')} />
                {canCost && <Input label={tr('estimates:BoqDialogs.proposedCostRate')} type="number" min="0" step="0.01" value={f.cost_rate} onChange={set('cost_rate')} />}
            </div>
            <p className="text-[13px] text-(--cms-muted)">{tr('estimates:msg.impact', { quantity: `${dq >= 0 ? '+' : ''}${dq}`, commercial: `${dc >= 0 ? '+' : ''}${INR(dc)}` })}</p>
            <Area label={tr('common:shared.reason')} value={f.reason} onChange={(v) => setF((c) => ({ ...c, reason: v }))} />
            <FormError message={error} />
        </Dialog>
    );
};

/** Approve (optionally linking an existing change order that carries the commercial effect) or reject a proposed revision. */
export const DecisionDialog = ({ estimateId, revision, projectId, onClose, onSaved }) => {
    useLanguage();
    const cos = useResource((signal) => (projectId ? projectApi.changeOrders(projectId, {}, signal) : Promise.resolve({ change_orders: [] })), [projectId]);
    const [note, setNote] = useState('');
    const [co, setCo] = useState('');
    const { busy, error, run } = useSubmit(onClose);
    const decide = (d) => run(async () => { await estimateApi.decideRevision(estimateId, revision.id, d, { note: note || undefined, change_order_id: d === 'approve' && co ? Number(co) : undefined }); onSaved(); });
    return (
        <Dialog id="boq-decision" title={tr('estimates:BoqDialogs.rev', { rev_no: revision.rev_no, item_label: revision.item_label })} onClose={onClose} footer={(<><Button text={tr('common:shared.reject')} variant="danger" onClick={() => decide('reject')} disabled={busy || !note.trim()} /><Button text={busy ? tr('common:shared.working') : tr('estimates:BoqDialogs.approveRevision')} onClick={() => decide('approve')} disabled={busy} /></>)}>
            <p className="text-[13px]">{revision.reason}</p>
            <p className="text-[13px] text-(--cms-muted)">{tr('estimates:BoqDialogs.commercialImpactQuantityImpactApproving', { commercial_impact: INR(revision.commercial_impact), quantity_impact: revision.quantity_impact })}</p>
            {cos.error && <ErrorNotice message={cos.error} onRetry={cos.reload} />}
            <SelectField label={tr('estimates:BoqDialogs.linkTheChangeOrderThat')} value={co} onChange={setCo} placeholder={tr('estimates:BoqDialogs.noChangeOrderLinked')} options={(cos.data?.change_orders ?? []).map((c) => ({ value: String(c.id), label: `${c.ref ?? `CO-${c.id}`} ${c.title ?? ''}`.trim() }))} />
            <Area label={tr('estimates:BoqDialogs.decisionNoteRequiredToReject')} value={note} onChange={setNote} />
            <FormError message={error} />
        </Dialog>
    );
};

export const ActionDialog = ({ title, needsNote, confirmText, onConfirm, onClose }) => {
    useLanguage();
    const [note, setNote] = useState('');
    const { busy, error, run } = useSubmit(onClose);
    return (
        <Dialog id="est-action" title={title} onClose={onClose} footer={(<><Button text={tr('estimates:BoqDialogs.back')} variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? tr('common:shared.working') : confirmText} onClick={() => run(() => onConfirm(note || undefined))} disabled={busy || (needsNote && !note.trim())} /></>)}>
            <Area label={needsNote ? tr('common:shared.reasonRequired') : tr('estimates:BoqDialogs.noteOptional')} value={note} onChange={setNote} />
            <FormError message={error} />
        </Dialog>
    );
};

/** Convert an approved estimate: create a new project (default) or link an existing project of the same client. */
export const ConvertDialog = ({ estimate, onClose, onDone }) => {
    useLanguage();
    const key = useRef(newRequestKey());
    const projects = useResource((signal) => projectApi.list({ client_id: estimate.client_id, limit: 100 }, signal), [estimate.client_id]);
    const [mode, setMode] = useState('create');
    const [f, setF] = useState({ name: estimate.project_name, location: '', planned_start: '', planned_end: '', project_id: '' });
    const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target ? e.target.value : e }));
    const { busy, error, run } = useSubmit(() => {});
    const go = () => run(async () => {
        const body = mode === 'link' ? { project_id: Number(f.project_id) } : { project: { name: f.name, location: f.location || undefined, planned_start: f.planned_start || undefined, planned_end: f.planned_end || undefined } };
        const r = await estimateApi.convert(estimate.id, body, key.current);
        onDone(r);
    });
    return (
        <Dialog id="est-convert" title={tr('estimates:BoqDialogs.convertToProject')} onClose={onClose} footer={(<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? tr('estimates:BoqDialogs.converting') : tr('estimates:BoqDialogs.convertAndFreezeBoq')} onClick={go} disabled={busy || (mode === 'link' && !f.project_id)} /></>)}>
            <p className="text-[13px]">{tr('estimates:BoqDialogs.theContractValueGrandTotal')}</p>
            <SelectField label={tr('common:shared.project')} value={mode} onChange={setMode} options={[{ value: 'create', label: tr('estimates:BoqDialogs.createANewProjectFor') }, { value: 'link', label: tr('estimates:BoqDialogs.linkAnExistingProjectOf') }]} />
            {mode === 'create' ? (
                <div className="grid gap-3 sm:grid-cols-2"><Input label={tr('common:shared.projectName')} value={f.name} onChange={set('name')} /><Input label={tr('common:shared.location')} value={f.location} onChange={set('location')} /><Input label={tr('common:shared.plannedStart')} type="date" value={f.planned_start} onChange={set('planned_start')} /><Input label={tr('common:shared.plannedEnd')} type="date" value={f.planned_end} onChange={set('planned_end')} /></div>
            ) : (
                <>
                    {projects.error && <ErrorNotice message={projects.error} onRetry={projects.reload} />}
                    <SelectField label={tr('estimates:BoqDialogs.existingProject')} value={f.project_id} onChange={set('project_id')} placeholder={tr('common:shared.chooseAProject')} options={(projects.data?.projects ?? []).map((p) => ({ value: String(p.id), label: p.name }))} />
                    <p className="text-[13px] text-(--cms-muted)">{tr('estimates:BoqDialogs.anExistingProjectBudgetIs')}</p>
                </>
            )}
            <FormError message={error} />
        </Dialog>
    );
};
