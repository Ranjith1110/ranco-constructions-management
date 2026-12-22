import { useRef, useState } from 'react';
import Button from '../Button';
import Input from '../Input';
import { newRequestKey } from '../leads/leadHooks';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Badge, ConfirmDialog, Dialog, ErrorNotice, FormError, SelectField } from '../projects/projectUi';
import { fieldApi } from './fieldApi';

/** View, add, rename, activate, deactivate and (when unused) delete labour categories. Categories in use are never deleted. */
export const CategoriesDialog = ({ onClose, onChanged, canManage }) => {
    const { data, error, loading, reload } = useResource((signal) => fieldApi.categories(signal), []);
    const [name, setName] = useState('');
    const [edit, setEdit] = useState(null);
    const [del, setDel] = useState(null);
    const act = useSubmit(() => {});
    const run = (work) => act.run(async () => { await work(); reload(); onChanged(); });
    return (
        <Dialog id="fo-categories" title="Labour categories" onClose={onClose}>
            {loading && <p aria-busy="true">Loading…</p>}{error && <ErrorNotice message={error} onRetry={reload} />}
            {canManage && (
                <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(async () => { await fieldApi.createCategory({ name }); setName(''); }); }}>
                    <div className="min-w-0 flex-1"><Input label="New category" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Steel Fixer" /></div>
                    <Button text="Add" onClick={() => name.trim() && run(async () => { await fieldApi.createCategory({ name }); setName(''); })} disabled={act.busy || !name.trim()} />
                </form>
            )}
            <FormError message={act.error} />
            {data && data.categories.length === 0 && <p>No categories yet. Add the trades your workers belong to.</p>}
            <ul className="divide-y divide-(--cms-line)">
                {data?.categories.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-2 py-2">
                        {edit?.id === c.id ? (
                            <>
                                <input aria-label="Category name" value={edit.name} maxLength={80} onChange={(e) => setEdit({ ...edit, name: e.target.value })} className="cms-field-control min-w-0 flex-1 bg-transparent px-2 py-1.5" />
                                <Button text="Save" onClick={() => run(async () => { await fieldApi.updateCategory(c.id, { name: edit.name }); setEdit(null); })} disabled={act.busy || !edit.name.trim()} />
                                <Button text="Cancel" variant="secondary" onClick={() => setEdit(null)} />
                            </>
                        ) : (
                            <>
                                <span className="min-w-0 flex-1 break-words font-semibold text-(--cms-ink)">{c.name} <span className="font-normal text-(--cms-muted)">· {c.worker_count} worker{c.worker_count === 1 ? '' : 's'}</span></span>
                                <Badge tone={c.active ? 'success' : 'neutral'}>{c.active ? 'Active' : 'Inactive'}</Badge>
                                {canManage && <div className="flex gap-3 text-xs">
                                    <button type="button" className="text-primary hover:underline" onClick={() => setEdit({ id: c.id, name: c.name })}>Rename</button>
                                    <button type="button" className="text-primary hover:underline" disabled={act.busy} onClick={() => run(() => fieldApi.updateCategory(c.id, { active: !c.active }))}>{c.active ? 'Deactivate' : 'Activate'}</button>
                                    {c.worker_count === 0 && <button type="button" className="text-(--cms-danger) hover:underline" onClick={() => setDel(c)}>Delete</button>}
                                </div>}
                            </>
                        )}
                    </li>
                ))}
            </ul>
            <p className="text-xs text-(--cms-muted)">Inactive categories stay on existing workers and history but cannot be chosen for new workers. A category with workers cannot be deleted.</p>
            {del && <ConfirmDialog id="fo-cat-del" title="Delete category" confirmText="Delete" busy={act.busy} error={act.error} onCancel={() => setDel(null)} onConfirm={() => run(async () => { await fieldApi.deleteCategory(del.id); setDel(null); })}><p>Delete the unused category <strong>{del.name}</strong>?</p></ConfirmDialog>}
        </Dialog>
    );
};

/** Add Labour. With a project the worker is assigned to it (a daily wage is then required); without one only the worker record is created. */
export const AddLabourDialog = ({ onClose, onSaved, projects, defaultProjectId, categories, worker, today }) => {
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
        onSaved(res.created === false ? `${res.worker.name} already exists — no duplicate was created` : `${f.name} added`);
    });
    const ok = f.name.trim() && (!assigning || (f.daily_wage && Number(f.daily_wage) > 0));
    return (
        <Dialog id="fo-add-labour" title={worker ? `Assign ${worker.name} to a project` : 'Add labour'} wide onClose={onClose} footer={(<><Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? 'Saving…' : worker ? 'Assign' : 'Save labour'} onClick={save} disabled={busy || !ok} /></>)}>
            <div className="grid gap-3 sm:grid-cols-2">
                <Input label="Full name" required value={f.name} onChange={set('name')} maxLength={150} disabled={Boolean(worker)} />
                <Input label="Phone number" type="tel" value={f.phone} onChange={set('phone')} maxLength={30} disabled={Boolean(worker)} />
                <SelectField label="Labour category" value={f.category_id} onChange={set('category_id')} placeholder="No category" options={categories.filter((c) => c.active !== false).map((c) => ({ value: String(c.id), label: c.name }))} />
                <SelectField label="Assign to project" value={f.project_id} onChange={set('project_id')} placeholder="Do not assign yet" options={projects.map((p) => ({ value: String(p.id), label: p.name }))} required={Boolean(worker)} />
                {assigning ? (
                    <>
                        <Input label="Joining date" type="date" value={f.joining_date} onChange={set('joining_date')} />
                        <Input label="Daily wage (₹)" required type="number" min="0" step="0.01" value={f.daily_wage} onChange={set('daily_wage')} helperText="Wage type: daily" />
                    </>
                ) : <SelectField label="Status" value={f.status} onChange={set('status')} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />}
            </div>
            <p className="text-xs text-(--cms-muted)">{assigning ? 'The worker joins the project but is not placed in any phase crew automatically; assign phases from the project timeline.' : 'Wages belong to a project assignment, so choose a project to set a daily wage. A worker without a project does not appear in daily attendance.'}</p>
            <FormError message={error} />
        </Dialog>
    );
};

export const EditLabourDialog = ({ worker, categories, onClose, onSaved }) => {
    const [f, setF] = useState({ name: worker.name, phone: worker.phone ?? '', category_id: worker.category_id ? String(worker.category_id) : '', status: worker.status });
    const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target ? e.target.value : e }));
    const { busy, error, run } = useSubmit(() => {});
    const save = () => run(async () => { await fieldApi.updateLabour(worker.id, { name: f.name, phone: f.phone, category_id: f.category_id ? Number(f.category_id) : null, status: f.status, version: worker.version }); onSaved(`${f.name} updated`); });
    return (
        <Dialog id="fo-edit-labour" title="Edit labour" wide onClose={onClose} footer={(<><Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? 'Saving…' : 'Save'} onClick={save} disabled={busy || !f.name.trim()} /></>)}>
            <div className="grid gap-3 sm:grid-cols-2">
                <Input label="Full name" required value={f.name} onChange={set('name')} maxLength={150} />
                <Input label="Phone number" type="tel" value={f.phone} onChange={set('phone')} maxLength={30} />
                <SelectField label="Labour category" value={f.category_id} onChange={set('category_id')} placeholder="No category" options={categories.filter((c) => c.active !== false || c.id === worker.category_id).map((c) => ({ value: String(c.id), label: c.active === false ? `${c.name} (inactive)` : c.name }))} />
                <SelectField label="Status" value={f.status} onChange={set('status')} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />
            </div>
            <p className="text-xs text-(--cms-muted)">Making a worker inactive stops new attendance; existing attendance and wages stay.</p>
            <FormError message={error} />
        </Dialog>
    );
};
