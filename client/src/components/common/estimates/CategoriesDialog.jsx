import { useState } from 'react';
import { FiTrash2 } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Badge, Dialog, ErrorNotice, FormError } from '../projects/projectUi';
import { estimateApi } from './estimateApi';
import { usePermissions } from '../permissions/permissionContext';

/** Estimate category master: add, rename, deactivate/activate, delete (only when no estimate uses it). */
const CategoriesDialog = ({ onClose, notify }) => {
    const { can } = usePermissions();
    const { data, error, loading, reload } = useResource((signal) => estimateApi.categories(true, signal), []);
    const [name, setName] = useState('');
    const [edit, setEdit] = useState(null);
    const act = useSubmit(() => {});
    const run = (work, message) => act.run(async () => { await work(); notify(message); setName(''); setEdit(null); reload(); });
    return (
        <Dialog id="est-categories" title="Estimate categories" onClose={onClose}>
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {loading && !data && <p className="text-(--cms-muted)">Loading…</p>}
            {(data?.can_edit && can('estimates.manage')) && (
                <div className="flex gap-2"><div className="min-w-0 flex-1"><Input aria-label="New category name" placeholder="New category name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></div><Button text="Add" onClick={() => run(() => estimateApi.createCategory(name), 'Category added')} disabled={act.busy || !name.trim()} /></div>
            )}
            {data && data.categories.length === 0 && <p className="text-[13px] text-(--cms-muted)">No categories yet. Add one to classify estimates.</p>}
            <ul className="flex flex-col divide-y divide-(--cms-line)">
                {(data?.categories ?? []).map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-2 py-2">
                        {edit?.id === c.id ? (
                            <><div className="min-w-0 flex-1"><Input aria-label="Category name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div><Button text="Save" onClick={() => run(() => estimateApi.updateCategory(c.id, { name: edit.name }), 'Category renamed')} disabled={act.busy} /><Button text="Cancel" variant="secondary" onClick={() => setEdit(null)} /></>
                        ) : (
                            <>
                                <span className="min-w-0 flex-1 font-semibold text-(--cms-ink)">{c.name}</span><Badge tone={c.status === 'active' ? 'success' : 'neutral'}>{c.status}</Badge><span className="text-xs text-(--cms-muted)">{c.estimate_count} estimates</span>
                                {(data.can_edit && can('estimates.manage')) && <>
                                    <button type="button" className="text-xs text-primary hover:underline" onClick={() => setEdit({ id: c.id, name: c.name })}>Rename</button>
                                    <button type="button" className="text-xs text-primary hover:underline" onClick={() => run(() => estimateApi.updateCategory(c.id, { status: c.status === 'active' ? 'inactive' : 'active' }), 'Category updated')}>{c.status === 'active' ? 'Deactivate' : 'Activate'}</button>
                                    <button type="button" aria-label={`Delete ${c.name}`} className="text-(--cms-muted) hover:text-(--cms-danger)" onClick={() => run(() => estimateApi.removeCategory(c.id), 'Category deleted')}><FiTrash2 size={15} /></button>
                                </>}
                            </>
                        )}
                    </li>
                ))}
            </ul>
            <FormError message={act.error} />
        </Dialog>
    );
};
export default CategoriesDialog;
