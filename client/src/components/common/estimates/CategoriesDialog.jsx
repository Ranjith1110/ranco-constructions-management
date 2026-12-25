import { useState } from 'react';
import { FiTrash2 } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Badge, Dialog, ErrorNotice, FormError } from '../projects/projectUi';
import { estimateApi } from './estimateApi';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

/** Estimate category master: add, rename, deactivate/activate, delete (only when no estimate uses it). */
const CategoriesDialog = ({ onClose, notify }) => {
    useLanguage();
    const { can } = usePermissions();
    const { data, error, loading, reload } = useResource((signal) => estimateApi.categories(true, signal), []);
    const [name, setName] = useState('');
    const [edit, setEdit] = useState(null);
    const act = useSubmit(() => {});
    const run = (work, message) => act.run(async () => { await work(); notify(message); setName(''); setEdit(null); reload(); });
    return (
        <Dialog id="est-categories" title={tr('estimates:CategoriesDialog.estimateCategories')} onClose={onClose}>
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {loading && !data && <p className="text-(--cms-muted)">{tr('common:shared.loading')}</p>}
            {(data?.can_edit && can('estimates.manage')) && (
                <div className="flex gap-2"><div className="min-w-0 flex-1"><Input aria-label={tr('estimates:CategoriesDialog.newCategoryName')} placeholder={tr('estimates:CategoriesDialog.newCategoryName')} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></div><Button text={tr('common:shared.add')} onClick={() => run(() => estimateApi.createCategory(name), tr('common:more.t73900ed4'))} disabled={act.busy || !name.trim()} /></div>
            )}
            {data && data.categories.length === 0 && <p className="text-[13px] text-(--cms-muted)">{tr('estimates:CategoriesDialog.noCategoriesYetAddOne')}</p>}
            <ul className="flex flex-col divide-y divide-(--cms-line)">
                {(data?.categories ?? []).map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-2 py-2">
                        {edit?.id === c.id ? (
                            <><div className="min-w-0 flex-1"><Input aria-label={tr('common:shared.categoryName')} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div><Button text={tr('common:shared.save')} onClick={() => run(() => estimateApi.updateCategory(c.id, { name: edit.name }), tr('common:more.t96e0436e'))} disabled={act.busy} /><Button text={tr('common:shared.cancel')} variant="secondary" onClick={() => setEdit(null)} /></>
                        ) : (
                            <>
                                <span className="min-w-0 flex-1 font-semibold text-(--cms-ink)">{c.name}</span><Badge tone={c.status === 'active' ? 'success' : 'neutral'}>{tv(c.status)}</Badge><span className="text-xs text-(--cms-muted)">{tr('estimates:CategoriesDialog.estimates', { estimate_count: c.estimate_count })}</span>
                                {(data.can_edit && can('estimates.manage')) && <>
                                    <button type="button" className="text-xs text-primary hover:underline" onClick={() => setEdit({ id: c.id, name: c.name })}>{tr('estimates:CategoriesDialog.rename')}</button>
                                    <button type="button" className="text-xs text-primary hover:underline" onClick={() => run(() => estimateApi.updateCategory(c.id, { status: c.status === 'active' ? 'inactive' : 'active' }), tr('common:more.tb3159dca'))}>{c.status === 'active' ? tr('common:shared.deactivate') : tr('common:shared.activate')}</button>
                                    <button type="button" aria-label={tr('common:shared.delete2', { name: c.name })} className="text-(--cms-muted) hover:text-(--cms-danger)" onClick={() => run(() => estimateApi.removeCategory(c.id), tr('common:more.t5e23de49'))}><FiTrash2 size={15} /></button>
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
