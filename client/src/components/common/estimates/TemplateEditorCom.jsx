import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FiArrowDown, FiArrowLeft, FiArrowUp, FiPlus, FiTrash2 } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { useRolePath } from '../roleContext';
import { useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { useResource, useSubmit } from '../projects/projectHooks';
import { ErrorNotice, FormError } from '../projects/projectUi';
import { textareaClasses } from '../projects/projectStyles';
import { estimateApi } from './estimateApi';
import { WORK_TYPES } from './estimateFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const UNIT_LIST = ['Nos', 'Sqft', 'Sqm', 'Rft', 'Rmt', 'Cft', 'Cum', 'Ton', 'Kg', 'Ltr', 'Bag', 'Set', 'LS', 'Day', 'Month', 'Drawing', 'Visit', 'Service'];
const move = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return arr; const c = [...arr]; [c[i], c[j]] = [c[j], c[i]]; return c; };
const blankItem = () => ({ item_code: '', description: '', unit: 'Nos', specification: '', work_type: '', quantity: '', selling_rate: '', cost_rate: '' });
const num = (x) => (x === '' || x === undefined || x === null ? 0 : Number(x));

const Editor = ({ template, canCost }) => {
    useLanguage();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { toast, notify } = useLeadToast();
    const [meta, setMeta] = useState({ name: template.name, description: template.description ?? '', category: template.category ?? '' });
    const [groups, setGroups] = useState(() => template.data.groups.map((g) => ({ ...g, scopes: g.scopes.map((s) => ({ ...s, items: s.items.map((i) => ({ ...i, quantity: i.quantity || '', selling_rate: i.selling_rate || '', cost_rate: i.cost_rate || '' })) })) })));
    const [version, setVersion] = useState(template.version);
    const [dirty, setDirty] = useState(false);
    const { busy, error, run } = useSubmit(() => {});
    const touch = (fn) => { setGroups(fn); setDirty(true); };
    const setGroup = (gi, patch) => touch((gs) => gs.map((g, i) => (i === gi ? { ...g, ...patch } : g)));
    const setScope = (gi, si, patch) => touch((gs) => gs.map((g, i) => (i === gi ? { ...g, scopes: g.scopes.map((s, j) => (j === si ? { ...s, ...patch } : s)) } : g)));
    const setItem = (gi, si, ii, patch) => touch((gs) => gs.map((g, i) => (i === gi ? { ...g, scopes: g.scopes.map((s, j) => (j === si ? { ...s, items: s.items.map((it, k) => (k === ii ? { ...it, ...patch } : it)) } : s)) } : g)));
    const save = () => run(async () => {
        const data = { groups: groups.map((g) => ({ name: g.name, scopes: g.scopes.map((s) => ({ ...s, items: s.items.map((i) => ({ ...i, item_code: i.item_code || undefined, work_type: i.work_type || undefined, quantity: num(i.quantity), selling_rate: num(i.selling_rate), ...(canCost ? { cost_rate: num(i.cost_rate) } : {}) })) })) })) };
        const r = await estimateApi.updateTemplate(template.id, { ...meta, data, version });
        setVersion(r.template.version); setDirty(false); notify(tr('estimates:TemplateEditorCom.templateSaved'));
    });
    const back = () => { if (dirty && !window.confirm(tr('estimates:TemplateEditorCom.youHaveUnsavedChangesLeave'))) return; navigate(rolePath('/estimates/library')); };
    const fld = 'w-full rounded border border-(--cms-line) bg-transparent px-2 py-1 text-[13px]';
    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div><button type="button" onClick={back} className="mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold text-(--cms-muted) hover:text-(--cms-ink)"><FiArrowLeft size={14} className="rtl:-scale-x-100" /> {tr('estimates:TemplateEditorCom.backToSetupLibrary')}</button><h1 className="text-(--cms-ink)">{tr('estimates:TemplateEditorCom.editTemplate')}</h1><p className="mt-1 text-xs text-(--cms-muted)">{tr('estimates:TemplateEditorCom.versionQuantitiesAndRatesAre', { version })}</p></div>
                <Button text={busy ? tr('common:shared.saving') : dirty ? tr('estimates:TemplateEditorCom.saveTemplate') : tr('estimates:TemplateEditorCom.saved')} onClick={save} disabled={busy || !dirty || !meta.name.trim()} />
            </div>
            <FormError message={error} />
            <div className="cms-panel mb-4 grid gap-3 p-4 sm:grid-cols-2">
                <Input label={tr('common:shared.name')} required value={meta.name} maxLength={150} onChange={(e) => { setMeta({ ...meta, name: e.target.value }); setDirty(true); }} />
                <Input label={tr('common:shared.category')} value={meta.category} maxLength={100} onChange={(e) => { setMeta({ ...meta, category: e.target.value }); setDirty(true); }} />
                <label className="text-xs font-semibold text-(--cms-ink-2) sm:col-span-2">{tr('common:shared.description')}<textarea rows={2} className={`${textareaClasses} mt-1.5 font-normal`} value={meta.description} maxLength={2000} onChange={(e) => { setMeta({ ...meta, description: e.target.value }); setDirty(true); }} /></label>
            </div>
            <div className="flex flex-col gap-4">
                {groups.length === 0 && <p className="text-[13px] text-(--cms-muted)">{tr('estimates:TemplateEditorCom.noGroupsYetAddA')}</p>}
                {groups.map((g, gi) => (
                    <section key={gi} className="cms-panel overflow-hidden">
                        <header className="flex flex-wrap items-center gap-2 border-b border-(--cms-line) p-3">
                            <input aria-label={tr('estimates:TemplateEditorCom.groupName', { value: gi + 1 })} placeholder={tr('estimates:TemplateEditorCom.groupName2')} value={g.name} maxLength={150} onChange={(e) => setGroup(gi, { name: e.target.value })} className={`${fld} min-w-0 flex-1 font-bold`} />
                            <button type="button" aria-label={tr('estimates:TemplateEditorCom.moveGroupUp')} onClick={() => touch((gs) => move(gs, gi, -1))}><FiArrowUp size={15} /></button><button type="button" aria-label={tr('estimates:TemplateEditorCom.moveGroupDown')} onClick={() => touch((gs) => move(gs, gi, 1))}><FiArrowDown size={15} /></button>
                            <button type="button" aria-label={tr('estimates:TemplateEditorCom.removeGroup')} className="hover:text-(--cms-danger)" onClick={() => touch((gs) => gs.filter((_, i) => i !== gi))}><FiTrash2 size={15} /></button>
                        </header>
                        {g.scopes.map((s, si) => (
                            <div key={si} className="border-b border-(--cms-line) last:border-0">
                                <div className="flex flex-wrap items-center gap-2 bg-(--cms-hover) p-3">
                                    <input aria-label={tr('estimates:TemplateEditorCom.scopeTitle')} placeholder={tr('estimates:TemplateEditorCom.scopeOfWork')} value={s.title} maxLength={200} onChange={(e) => setScope(gi, si, { title: e.target.value })} className={`${fld} min-w-0 flex-1 font-semibold`} />
                                    <button type="button" aria-label={tr('estimates:TemplateEditorCom.moveScopeUp')} onClick={() => setGroup(gi, { scopes: move(g.scopes, si, -1) })}><FiArrowUp size={15} /></button><button type="button" aria-label={tr('estimates:TemplateEditorCom.moveScopeDown')} onClick={() => setGroup(gi, { scopes: move(g.scopes, si, 1) })}><FiArrowDown size={15} /></button>
                                    <button type="button" aria-label={tr('estimates:TemplateEditorCom.removeScope')} className="hover:text-(--cms-danger)" onClick={() => setGroup(gi, { scopes: g.scopes.filter((_, j) => j !== si) })}><FiTrash2 size={15} /></button>
                                </div>
                                <div className="flex flex-col gap-2 p-3">
                                    {s.items.map((it, ii) => (
                                        <div key={ii} className="grid grid-cols-12 items-end gap-2 rounded border border-(--cms-line) p-2">
                                            <label className="col-span-6 text-xs sm:col-span-2">{tr('common:shared.code')}<input className={fld} value={it.item_code ?? ''} maxLength={40} onChange={(e) => setItem(gi, si, ii, { item_code: e.target.value })} /></label>
                                            <label className="col-span-12 text-xs sm:col-span-6">{tr('common:shared.description')}<input className={fld} value={it.description} maxLength={500} onChange={(e) => setItem(gi, si, ii, { description: e.target.value })} /></label>
                                            <label className="col-span-6 text-xs sm:col-span-2">{tr('common:shared.unit')}<select className={fld} value={it.unit} onChange={(e) => setItem(gi, si, ii, { unit: e.target.value })}>{UNIT_LIST.map((u) => <option key={u}>{u}</option>)}</select></label>
                                            <div className="col-span-12 flex justify-end gap-2 sm:col-span-2"><button type="button" aria-label={tr('estimates:TemplateEditorCom.moveItemUp')} onClick={() => setScope(gi, si, { items: move(s.items, ii, -1) })}><FiArrowUp size={15} /></button><button type="button" aria-label={tr('estimates:TemplateEditorCom.moveItemDown')} onClick={() => setScope(gi, si, { items: move(s.items, ii, 1) })}><FiArrowDown size={15} /></button><button type="button" aria-label={tr('common:shared.removeItem')} className="hover:text-(--cms-danger)" onClick={() => setScope(gi, si, { items: s.items.filter((_, k) => k !== ii) })}><FiTrash2 size={15} /></button></div>
                                            <label className="col-span-4 text-xs sm:col-span-2">{tr('estimates:TemplateEditorCom.defaultQty')}<input type="number" min="0" className={fld} value={it.quantity} onChange={(e) => setItem(gi, si, ii, { quantity: e.target.value })} /></label>
                                            <label className="col-span-4 text-xs sm:col-span-2">{tr('common:shared.sellingRate')}<input type="number" min="0" className={fld} value={it.selling_rate} onChange={(e) => setItem(gi, si, ii, { selling_rate: e.target.value })} /></label>
                                            {canCost && <label className="col-span-4 text-xs sm:col-span-2">{tr('common:shared.costRate')}<input type="number" min="0" className={fld} value={it.cost_rate} onChange={(e) => setItem(gi, si, ii, { cost_rate: e.target.value })} /></label>}
                                            <label className="col-span-12 text-xs sm:col-span-3">{tr('estimates:TemplateEditorCom.workType')}<select className={fld} value={it.work_type ?? ''} onChange={(e) => setItem(gi, si, ii, { work_type: e.target.value })}><option value="">{tr('common:shared.notSpecified')}</option>{WORK_TYPES.map((w) => <option key={w.value} value={w.value}>{tv(w.label)}</option>)}</select></label>
                                            <label className="col-span-12 text-xs sm:col-span-3">{tr('estimates:TemplateEditorCom.specification')}<input className={fld} value={it.specification ?? ''} maxLength={2000} onChange={(e) => setItem(gi, si, ii, { specification: e.target.value })} /></label>
                                        </div>
                                    ))}
                                    <div><Button text={tr('common:shared.addItem')} variant="secondary" icon={FiPlus} onClick={() => setScope(gi, si, { items: [...s.items, blankItem()] })} /></div>
                                </div>
                            </div>
                        ))}
                        <div className="p-3"><Button text={tr('estimates:TemplateEditorCom.addScope')} variant="secondary" icon={FiPlus} onClick={() => setGroup(gi, { scopes: [...g.scopes, { title: '', items: [] }] })} /></div>
                    </section>
                ))}
                <div><Button text={tr('estimates:TemplateEditorCom.addGroup')} icon={FiPlus} onClick={() => touch((gs) => [...gs, { name: '', scopes: [] }])} /></div>
            </div>
        </div>
    );
};

const TemplateEditorCom = () => {
    useLanguage();
    const { templateId } = useParams();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { data, error, loading, reload } = useResource((signal) => estimateApi.template(templateId, signal), [templateId]);
    const t = data?.template;
    if (error) return <div className="cms-page"><ErrorNotice message={error} onRetry={reload} /></div>;
    if (loading || !t) return <div className="cms-page"><div className="cms-panel h-32 animate-pulse" aria-busy="true" /></div>;
    if (t.is_builtin) return <div className="cms-page"><div className="cms-panel p-4 text-[13px]"><p>{tr('estimates:TemplateEditorCom.theBuiltInTemplateIs')}</p><div className="mt-3"><Button text={tr('estimates:TemplateEditorCom.backToSetupLibrary')} onClick={() => navigate(rolePath('/estimates/library'))} /></div></div></div>;
    return <Editor key={`${t.id}-${t.version}`} template={t} canCost />;
};
export default TemplateEditorCom;
