import { useRef, useState } from 'react';
import Button from '../Button';
import Input from '../Input';
import { newRequestKey } from '../leads/leadHooks';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Badge, ConfirmDialog, Dialog, ErrorNotice, FormError, SelectField } from '../projects/projectUi';
import { fieldApi } from './fieldApi';
import { tr, useLanguage } from '../../../i18n';

/** View, add, rename, activate, deactivate and (when unused) delete labour categories. Categories in use are never deleted. */
export const CategoriesDialog = ({ onClose, onChanged, canManage }) => {
    useLanguage();
    const { data, error, loading, reload } = useResource((signal) => fieldApi.categories(signal), []);
    const [name, setName] = useState('');
    const [edit, setEdit] = useState(null);
    const [del, setDel] = useState(null);
    const act = useSubmit(() => {});
    const run = (work) => act.run(async () => { await work(); reload(); onChanged(); });
    return (
        <Dialog id="fo-categories" title={tr('fieldOperations:FieldDialogs.labourCategories')} onClose={onClose}>
            {loading && <p aria-busy="true">{tr('common:shared.loading')}</p>}{error && <ErrorNotice message={error} onRetry={reload} />}
            {canManage && (
                <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(async () => { await fieldApi.createCategory({ name }); setName(''); }); }}>
                    <div className="min-w-0 flex-1"><Input label={tr('fieldOperations:FieldDialogs.newCategory')} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={tr('fieldOperations:FieldDialogs.eGSteelFixer')} /></div>
                    <Button text={tr('common:shared.add')} onClick={() => name.trim() && run(async () => { await fieldApi.createCategory({ name }); setName(''); })} disabled={act.busy || !name.trim()} />
                </form>
            )}
            <FormError message={act.error} />
            {data && data.categories.length === 0 && <p>{tr('fieldOperations:FieldDialogs.noCategoriesYetAddThe')}</p>}
            <ul className="divide-y divide-(--cms-line)">
                {data?.categories.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-2 py-2">
                        {edit?.id === c.id ? (
                            <>
                                <input aria-label={tr('common:shared.categoryName')} value={edit.name} maxLength={80} onChange={(e) => setEdit({ ...edit, name: e.target.value })} className="cms-field-control min-w-0 flex-1 bg-transparent px-2 py-1.5" />
                                <Button text={tr('common:shared.save')} onClick={() => run(async () => { await fieldApi.updateCategory(c.id, { name: edit.name }); setEdit(null); })} disabled={act.busy || !edit.name.trim()} />
                                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={() => setEdit(null)} />
                            </>
                        ) : (
                            <>
                                <span className="min-w-0 flex-1 break-words font-semibold text-(--cms-ink)">{c.name} <span className="font-normal text-(--cms-muted)">· {tr('fieldOperations:msg.workers', { count: c.worker_count })}</span></span>
                                <Badge tone={c.active ? 'success' : 'neutral'}>{c.active ? tr('common:shared.active') : tr('common:shared.inactive')}</Badge>
                                {canManage && <div className="flex gap-3 text-xs">
                                    <button type="button" className="text-primary hover:underline" onClick={() => setEdit({ id: c.id, name: c.name })}>{tr('fieldOperations:FieldDialogs.rename')}</button>
                                    <button type="button" className="text-primary hover:underline" disabled={act.busy} onClick={() => run(() => fieldApi.updateCategory(c.id, { active: !c.active }))}>{c.active ? tr('common:shared.deactivate') : tr('common:shared.activate')}</button>
                                    {c.worker_count === 0 && <button type="button" className="text-(--cms-danger) hover:underline" onClick={() => setDel(c)}>{tr('common:shared.delete')}</button>}
                                </div>}
                            </>
                        )}
                    </li>
                ))}
            </ul>
            <p className="text-xs text-(--cms-muted)">{tr('fieldOperations:FieldDialogs.inactiveCategoriesStayOnExisting')}</p>
            {del && <ConfirmDialog id="fo-cat-del" title={tr('fieldOperations:FieldDialogs.deleteCategory')} confirmText={tr('common:more.tf6fdbe48')} busy={act.busy} error={act.error} onCancel={() => setDel(null)} onConfirm={() => run(async () => { await fieldApi.deleteCategory(del.id); setDel(null); })}><p>{tr('fieldOperations:FieldDialogs.deleteTheUnusedCategory')} <strong>{del.name}</strong>?</p></ConfirmDialog>}
        </Dialog>
    );
};

/** Add Labour. With a project the worker is assigned to it (a daily wage is then required); without one only the worker record is created. */
export const AddLabourDialog = ({ onClose, onSaved, projects, defaultProjectId, categories, worker, today }) => {
    useLanguage();
    const key = useRef(newRequestKey());
    const [f, setF] = useState({ name: worker?.name ?? '', phone: worker?.phone ?? '', category_id: worker?.category_id ? String(worker.category_id) : '', project_id: defaultProjectId ? String(defaultProjectId) : '', joining_date: today, daily_wage: '', status: 'active' });
    const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target ? e.target.value : e }));
    const { busy, error, run } = useSubmit(() => {});
    const assigning = Boolean(f.project_id);
    const save = () => run(async () => {
        const body = { name: f.name, phone: f.phone || undefined, category_id: f.category_id ? Number(f.category_id) : undefined };
        if (assigning) Object.assign(body, { project_id: Number(f.project_id), joining_date: f.joining_date, daily_wage: f.daily_wage, wage_type: 'daily' });
        else body.status = f.status;
        if (worker) body.worker_id = worker.id;
        const res = await fieldApi.addLabour(body, key.current);
        onSaved(res.created === false ? tr('common:more.t31685869', { name: res.worker.name }) : `${f.name} added`);
    });
    const ok = f.name.trim() && (!assigning || (f.daily_wage && Number(f.daily_wage) > 0));
    return (
        <Dialog id="fo-add-labour" title={worker ? tr('fieldOperations:FieldDialogs.assignToAProject', { name: worker.name }) : tr('common:shared.addLabour')} wide onClose={onClose} footer={(<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? tr('common:shared.saving') : worker ? tr('fieldOperations:FieldDialogs.assign') : tr('fieldOperations:FieldDialogs.saveLabour')} onClick={save} disabled={busy || !ok} /></>)}>
            <div className="grid gap-3 sm:grid-cols-2">
                <Input label={tr('common:shared.fullName')} required value={f.name} onChange={set('name')} maxLength={150} disabled={Boolean(worker)} />
                <Input label={tr('common:shared.phoneNumber')} type="tel" value={f.phone} onChange={set('phone')} maxLength={30} disabled={Boolean(worker)} />
                <SelectField label={tr('fieldOperations:FieldDialogs.labourCategory')} value={f.category_id} onChange={set('category_id')} placeholder={tr('common:shared.noCategory')} options={categories.filter((c) => c.active !== false).map((c) => ({ value: String(c.id), label: c.name }))} />
                <SelectField label={tr('fieldOperations:FieldDialogs.assignToProject')} value={f.project_id} onChange={set('project_id')} placeholder={tr('fieldOperations:FieldDialogs.doNotAssignYet')} options={projects.map((p) => ({ value: String(p.id), label: p.name }))} required={Boolean(worker)} />
                {assigning ? (
                    <>
                        <Input label={tr('common:shared.joiningDate')} type="date" value={f.joining_date} onChange={set('joining_date')} />
                        <Input label={tr('fieldOperations:FieldDialogs.dailyWage')} required type="number" min="0" step="0.01" value={f.daily_wage} onChange={set('daily_wage')} helperText={tr('common:more.t892dfca3')} />
                    </>
                ) : <SelectField label={tr('common:shared.status')} value={f.status} onChange={set('status')} options={[{ value: 'active', label: tr('common:shared.active') }, { value: 'inactive', label: tr('common:shared.inactive') }]} />}
            </div>
            <p className="text-xs text-(--cms-muted)">{assigning ? tr('fieldOperations:FieldDialogs.theWorkerJoinsTheProject') : tr('fieldOperations:FieldDialogs.wagesBelongToAProject')}</p>
            <FormError message={error} />
        </Dialog>
    );
};

export const EditLabourDialog = ({ worker, categories, onClose, onSaved }) => {
    useLanguage();
    const [f, setF] = useState({ name: worker.name, phone: worker.phone ?? '', category_id: worker.category_id ? String(worker.category_id) : '', status: worker.status });
    const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target ? e.target.value : e }));
    const { busy, error, run } = useSubmit(() => {});
    const save = () => run(async () => { await fieldApi.updateLabour(worker.id, { name: f.name, phone: f.phone, category_id: f.category_id ? Number(f.category_id) : null, status: f.status, version: worker.version }); onSaved(`${f.name} updated`); });
    return (
        <Dialog id="fo-edit-labour" title={tr('fieldOperations:FieldDialogs.editLabour')} wide onClose={onClose} footer={(<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? tr('common:shared.saving') : tr('common:shared.save')} onClick={save} disabled={busy || !f.name.trim()} /></>)}>
            <div className="grid gap-3 sm:grid-cols-2">
                <Input label={tr('common:shared.fullName')} required value={f.name} onChange={set('name')} maxLength={150} />
                <Input label={tr('common:shared.phoneNumber')} type="tel" value={f.phone} onChange={set('phone')} maxLength={30} />
                <SelectField label={tr('fieldOperations:FieldDialogs.labourCategory')} value={f.category_id} onChange={set('category_id')} placeholder={tr('common:shared.noCategory')} options={categories.filter((c) => c.active !== false || c.id === worker.category_id).map((c) => ({ value: String(c.id), label: c.active === false ? `${c.name} (inactive)` : c.name }))} />
                <SelectField label={tr('common:shared.status')} value={f.status} onChange={set('status')} options={[{ value: 'active', label: tr('common:shared.active') }, { value: 'inactive', label: tr('common:shared.inactive') }]} />
            </div>
            <p className="text-xs text-(--cms-muted)">{tr('fieldOperations:FieldDialogs.makingAWorkerInactiveStops')}</p>
            <FormError message={error} />
        </Dialog>
    );
};
