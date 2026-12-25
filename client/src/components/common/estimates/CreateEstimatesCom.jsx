import { useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FiArrowLeft, FiPlus, FiTrash2 } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { PersonaLine, PersonaSuffix } from '../RolePersona';
import { useRolePath } from '../roleContext';
import { newRequestKey } from '../leads/leadHooks';
import { leadApi } from '../leads/leadApi';
import { useResource, useSubmit } from '../projects/projectHooks';
import { projectApi } from '../projects/projectApi';
import { ErrorNotice, FormError, SelectField } from '../projects/projectUi';
import { textareaClasses } from '../projects/projectStyles';
import { estimateApi } from './estimateApi';
import { today } from './estimateFormat';
import { PricingBadge, TypeBadge } from './templateUi';
import { tr, useLanguage } from '../../../i18n';

const blankItem = () => ({ description: '', unit: 'Nos', quantity: '', selling_rate: '', cost_rate: '' });

// Create an estimate. Clients, categories, templates, leads and projects are loaded from the server; nothing is hardcoded.
const CreateEstimatesCom = () => {
    useLanguage();
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const rolePath = useRolePath();
    const key = useRef(newRequestKey());
    const opts = useResource((signal) => estimateApi.options(signal), []);
    const leads = useResource((signal) => leadApi.list({ limit: 100 }, signal).catch(() => ({ leads: [] })), []);
    const [f, setF] = useState({ client_id: '', project_name: '', project_id: '', lead_id: '', category_id: '', estimate_date: today(), phase_label: '', template_id: params.get('template') ?? '', notes: '', status: 'draft' });
    const [mode, setMode] = useState(params.get('template') ? 'template' : 'blank');
    const [items, setItems] = useState([]);
    const [files, setFiles] = useState([]);
    const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target ? e.target.value : e }));
    const projects = useResource((signal) => (f.client_id ? projectApi.list({ client_id: f.client_id, limit: 100 }, signal) : Promise.resolve({ projects: [] })), [f.client_id]);
    const { busy, error, run } = useSubmit(() => {});
    const [warn, setWarn] = useState('');
    const canCost = true;

    const save = () => run(async () => {
        const body = { ...f, client_id: Number(f.client_id) || undefined, project_id: f.project_id ? Number(f.project_id) : undefined, lead_id: f.lead_id ? Number(f.lead_id) : undefined, category_id: f.category_id ? Number(f.category_id) : undefined, template_id: mode === 'template' && f.template_id ? Number(f.template_id) : undefined,
            items: (mode === 'blank' ? items : []).filter((i) => i.description.trim()).map((i) => ({ description: i.description, unit: i.unit, quantity: Number(i.quantity) || 0, selling_rate: Number(i.selling_rate) || 0, cost_rate: Number(i.cost_rate) || 0 })) };
        const res = await estimateApi.create(body, key.current);
        const id = res.estimate.id;
        for (const file of files) {
            try { await estimateApi.uploadDrawing(id, file); } catch (e) { setWarn(tr('common:more.t8d9d0904', { name: file.name, message: e.message })); navigate(rolePath(`/estimates/${id}/boq`), { state: { warn: e.message } }); return; }
        }
        navigate(rolePath(`/estimates/${id}/boq`));
    });

    return (
        <div className="cms-page flex w-full flex-col">
            <div className="cms-feature-header">
                <button type="button" onClick={() => navigate(rolePath('/estimates'))} className="mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold text-(--cms-muted) hover:text-(--cms-ink)"><FiArrowLeft size={14} className="rtl:-scale-x-100" /> {tr('common:shared.backToEstimates')}</button>
                <p className="flex items-center gap-2 text-xs font-semibold text-(--cms-muted)">{tr('common:shared.preConstruction')}<PersonaSuffix /></p>
                <h1 className="mt-1 text-(--cms-ink)">{tr('estimates:CreateEstimatesCom.createEstimate')}</h1>
                <PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" />
            </div>
            {opts.error && <ErrorNotice message={opts.error} onRetry={opts.reload} />}
            <div className="cms-panel flex flex-col gap-4 p-4">
                <fieldset className="flex flex-col gap-2"><legend className="mb-1 text-xs font-semibold text-(--cms-ink-2)">{tr('estimates:CreateEstimatesCom.howDoYouWantTo')}</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                        {[['blank', tr('common:more.t1f1ffe9c'), tr('common:more.t78507a7c')], ['template', tr('common:more.t94254deb'), tr('common:more.t506084e1')]].map(([v, t, d]) => (
                            <label key={v} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-[13px] ${mode === v ? 'border-primary bg-(--cms-hover)' : 'border-(--cms-line)'}`}><input type="radio" name="estimate-mode" checked={mode === v} onChange={() => setMode(v)} className="mt-0.5" /><span><span className="block font-semibold text-(--cms-ink)">{t}</span><span className="text-(--cms-muted)">{d}</span></span></label>
                        ))}
                    </div>
                    {mode === 'template' && (
                        <div className="flex flex-col gap-2" role="radiogroup" aria-label={tr('estimates:CreateEstimatesCom.template')}>
                            {opts.loading && <p className="text-[13px] text-(--cms-muted)">{tr('estimates:CreateEstimatesCom.loadingTemplates')}</p>}
                            {!opts.loading && (opts.data?.templates ?? []).length === 0 && <p className="text-[13px] text-(--cms-muted)">{tr('estimates:CreateEstimatesCom.thereAreNoActiveTemplates')}</p>}
                            {(opts.data?.templates ?? []).map((t) => (
                                <label key={t.id} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-[13px] ${String(t.id) === String(f.template_id) ? 'border-primary bg-(--cms-hover)' : 'border-(--cms-line)'}`}>
                                    <input type="radio" name="template" className="mt-0.5" checked={String(t.id) === String(f.template_id)} onChange={() => setF((c) => ({ ...c, template_id: String(t.id), category_id: c.category_id }))} />
                                    <span className="min-w-0"><span className="flex flex-wrap items-center gap-2 font-semibold text-(--cms-ink)">{t.name}<TypeBadge builtin={t.is_builtin} /><PricingBadge status={t.pricing_status} /></span>
                                        {t.description && <span className="block text-(--cms-muted)">{t.description}</span>}
                                        <span className="block text-xs text-(--cms-ink-2)">{tr('estimates:msg.templateCounts', { groups: t.groups, scopes: t.scopes, items: t.items })}{t.items_needing_pricing ? ` · ${tr('estimates:msg.needPricing', { count: t.items_needing_pricing })}` : ''} {tr('estimates:CreateEstimatesCom.version')} {t.version}</span></span>
                                </label>
                            ))}
                            {mode === 'template' && !f.template_id && <p className="text-xs text-(--cms-muted)">{tr('estimates:CreateEstimatesCom.pickATemplateToContinue')}</p>}
                            {f.template_id && <p className="text-xs text-(--cms-muted)" role="status">{tr('estimates:CreateEstimatesCom.itsItemsWillBeCopied')}</p>}
                        </div>
                    )}
                </fieldset>
                <div className="grid gap-3 sm:grid-cols-2">
                    <SelectField label={tr('common:shared.client')} required value={f.client_id} onChange={(v) => setF((c) => ({ ...c, client_id: v, project_id: '' }))} placeholder={opts.loading ? tr('estimates:CreateEstimatesCom.loadingClients') : tr('estimates:CreateEstimatesCom.selectAnExistingClient')} options={(opts.data?.clients ?? []).map((c) => ({ value: String(c.id), label: c.company ? `${c.name} (${c.company})` : c.name }))} />
                    <Input label={tr('common:shared.projectName')} required value={f.project_name} onChange={set('project_name')} maxLength={200} />
                    <SelectField label={tr('estimates:CreateEstimatesCom.existingProjectOptional')} value={f.project_id} onChange={set('project_id')} placeholder={f.client_id ? tr('estimates:CreateEstimatesCom.notLinked') : tr('estimates:CreateEstimatesCom.chooseAClientFirst')} options={(projects.data?.projects ?? []).map((p) => ({ value: String(p.id), label: p.name }))} />
                    <SelectField label={tr('estimates:CreateEstimatesCom.relatedLeadOptional')} value={f.lead_id} onChange={set('lead_id')} placeholder={tr('estimates:CreateEstimatesCom.noLead')} options={(leads.data?.leads ?? []).map((l) => ({ value: String(l.id), label: l.name }))} />
                    <SelectField label={tr('estimates:CreateEstimatesCom.estimateCategory')} value={f.category_id} onChange={set('category_id')} placeholder={tr('common:shared.noCategory')} options={(opts.data?.categories ?? []).map((c) => ({ value: String(c.id), label: c.name }))} />
                    <Input label={tr('estimates:CreateEstimatesCom.estimateDate')} type="date" value={f.estimate_date} onChange={set('estimate_date')} />
                    <Input label={tr('estimates:CreateEstimatesCom.projectPhaseOptional')} value={f.phase_label} onChange={set('phase_label')} maxLength={120} />
                    <SelectField label={tr('common:shared.status')} value={f.status} onChange={set('status')} options={[{ value: 'draft', label: tr('common:shared.draft') }, { value: 'submitted', label: tr('common:shared.submitForReview') }]} />
                    <label className="text-xs font-semibold text-(--cms-ink-2)">{tr('estimates:CreateEstimatesCom.drawingsPdfOrImageUp')}
                        <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp" className="mt-1.5 block w-full text-[13px]" onChange={(e) => setFiles([...e.target.files].slice(0, 10))} /></label>
                </div>
                {mode === 'blank' && <div className="flex flex-col gap-2">
                    <h3 className="text-xs font-semibold text-(--cms-muted)">{tr('estimates:CreateEstimatesCom.initialBoqItemsOptionalYou')}</h3>
                    {items.map((it, i) => (
                        <div key={i} className="grid grid-cols-12 items-end gap-2">
                            <div className="col-span-12 sm:col-span-4"><Input aria-label={tr('common:shared.description')} placeholder={tr('common:shared.description')} value={it.description} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} /></div>
                            <div className="col-span-3 sm:col-span-1"><Input aria-label={tr('common:shared.unit')} placeholder={tr('common:shared.unit')} value={it.unit} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))} /></div>
                            <div className="col-span-3 sm:col-span-2"><Input aria-label={tr('common:shared.quantity')} placeholder={tr('common:shared.qty')} type="number" min="0" value={it.quantity} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} /></div>
                            <div className="col-span-3 sm:col-span-2"><Input aria-label={tr('common:shared.sellingRate')} placeholder={tr('common:shared.sellingRate')} type="number" min="0" value={it.selling_rate} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, selling_rate: e.target.value } : x)))} /></div>
                            {canCost && <div className="col-span-3 sm:col-span-2"><Input aria-label={tr('common:shared.costRate')} placeholder={tr('common:shared.costRate')} type="number" min="0" value={it.cost_rate} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, cost_rate: e.target.value } : x)))} /></div>}
                            <button type="button" aria-label={tr('common:shared.removeItem')} className="col-span-1 pb-3 text-(--cms-muted) hover:text-(--cms-danger)" onClick={() => setItems(items.filter((_, j) => j !== i))}><FiTrash2 size={16} /></button>
                        </div>
                    ))}
                    <div><Button text={tr('common:shared.addItem')} variant="secondary" icon={FiPlus} onClick={() => setItems([...items, blankItem()])} /></div>
                </div>}
                <label className="text-xs font-semibold text-(--cms-ink-2)">{tr('common:shared.notes')}<textarea rows={3} className={`${textareaClasses} mt-1.5 font-normal`} value={f.notes} onChange={set('notes')} maxLength={5000} /></label>
                <FormError message={error || warn} />
                <div className="flex justify-end gap-3 border-t border-(--cms-line) pt-4"><Button text={tr('common:shared.cancel')} variant="secondary" onClick={() => navigate(rolePath('/estimates'))} disabled={busy} /><Button text={busy ? tr('common:shared.creating') : tr('estimates:CreateEstimatesCom.createEstimate')} onClick={save} disabled={busy || (mode === 'template' && !f.template_id)} /></div>
            </div>
        </div>
    );
};

export default CreateEstimatesCom;
