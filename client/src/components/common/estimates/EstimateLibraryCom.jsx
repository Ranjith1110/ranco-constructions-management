import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiArrowLeft, FiBookOpen, FiSearch } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { PersonaLine } from '../RolePersona';
import { useRolePath } from '../roleContext';
import { useDebounced, useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { saveBlob } from '../leads/downloadBlob';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Badge, ConfirmDialog, Dialog, EmptyPanel, ErrorNotice, FilterSelect, FormError } from '../projects/projectUi';
import { textareaClasses } from '../projects/projectStyles';
import { estimateApi } from './estimateApi';
import { PricingBadge, TemplateTree, TypeBadge } from './templateUi';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';

const STEPS = ['Pick a template', 'Use it to start an estimate', 'Edit, price and send'];

const NewDialog = ({ onClose, onCreated }) => {
    useLanguage();
    const [f, setF] = useState({ name: '', description: '', category: '' });
    const { busy, error, run } = useSubmit(onClose);
    const save = () => run(async () => { const r = await estimateApi.createTemplate({ ...f, data: { groups: [] } }); onCreated(r.template); });
    return (
        <Dialog id="tpl-new" title={tr('estimates:EstimateLibraryCom.newTemplate')} onClose={onClose} footer={(<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? tr('common:shared.creating') : tr('estimates:EstimateLibraryCom.createAndAddScopes')} onClick={save} disabled={busy || !f.name.trim()} /></>)}>
            <Input label={tr('common:shared.name')} required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={150} />
            <Input label={tr('common:shared.category')} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} maxLength={100} />
            <label className="text-xs font-semibold text-(--cms-ink-2)">{tr('common:shared.description')}<textarea rows={3} className={`${textareaClasses} mt-1.5 font-normal`} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={2000} /></label>
            <p className="text-[13px] text-(--cms-muted)">{tr('estimates:EstimateLibraryCom.aBlankTemplateOpensIn')}</p>
            <FormError message={error} />
        </Dialog>
    );
};

const ViewDialog = ({ id, onClose, onUse }) => {
    useLanguage();
    const { data, error, loading, reload } = useResource((signal) => estimateApi.template(id, signal), [id]);
    const t = data?.template;
    return (
        <Dialog id="tpl-view" title={t?.name ?? tr('estimates:EstimateLibraryCom.template')} wide onClose={onClose} footer={t && t.status === 'active' && <Button text={tr('estimates:EstimateLibraryCom.useThisTemplate')} onClick={() => onUse(t)} />}>
            {loading && <p className="text-(--cms-muted)">{tr('common:shared.loading')}</p>}{error && <ErrorNotice message={error} onRetry={reload} />}
            {t && <>
                <div className="flex flex-wrap items-center gap-2"><TypeBadge builtin={t.is_builtin} />{t.category && <Badge tone="neutral">{t.category}</Badge>}<PricingBadge status={t.pricing_status} /><span className="text-xs text-(--cms-muted)">{tr('estimates:EstimateLibraryCom.versionGroupsScopesItems', { version: t.version, groups: t.groups, scopes: t.scopes, items: t.items })}</span></div>
                {t.description && <p className="text-[13px]">{t.description}</p>}
                <TemplateTree data={t.data} canCost={t.data.groups.some((g) => g.scopes.some((s) => s.items.some((i) => i.cost_rate !== undefined)))} />
            </>}
        </Dialog>
    );
};

const ImportDialog = ({ onClose, onDone }) => {
    useLanguage();
    const [file, setFile] = useState(null);
    const [meta, setMeta] = useState({ name: '', category: '' });
    const [payload, setPayload] = useState(null);
    const [pre, setPre] = useState(null);
    const act = useSubmit(() => {});
    const pick = (f) => act.run(async () => {
        setPre(null);
        if (f.size > 1024 * 1024) throw new Error(tr('estimates:EstimateLibraryCom.theFileIsLargerThan'));
        const text = await f.text();
        const isCsv = /\.csv$/i.test(f.name) || f.type === 'text/csv';
        let body;
        if (isCsv) body = { format: 'csv', name: meta.name || f.name.replace(/\.csv$/i, ''), category: meta.category || undefined, csv: text };
        else { try { body = JSON.parse(text); } catch { throw new Error(tr('estimates:EstimateLibraryCom.thatFileIsNotValid')); } if (meta.name) body.name = meta.name; }
        setFile(f); setPayload(body);
        setPre(await estimateApi.previewImport(body));
    });
    const commit = () => act.run(async () => { const r = await estimateApi.importTemplate(payload); onDone(r); });
    return (
        <Dialog id="tpl-import" title={tr('estimates:EstimateLibraryCom.importTemplate')} wide onClose={onClose} footer={(<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={act.busy} /><Button text={act.busy ? tr('common:shared.working') : tr('estimates:EstimateLibraryCom.importTemplate')} onClick={commit} disabled={act.busy || !pre?.ok} /></>)}>
            <p className="text-[13px] text-(--cms-muted)">{tr('estimates:EstimateLibraryCom.uploadATemplateExportedFrom')} <code>{tr('estimates:EstimateLibraryCom.groupScopeItemCodeDescription')}</code>{tr('estimates:EstimateLibraryCom.requiredGroupScopeDescriptionUnit')}</p>
            <div className="grid gap-3 sm:grid-cols-2"><Input label={tr('estimates:EstimateLibraryCom.templateNameCsvOptionalFor')} value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} /><Input label={tr('estimates:EstimateLibraryCom.categoryOptional')} value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value })} /></div>
            <input type="file" aria-label={tr('estimates:EstimateLibraryCom.templateFile')} accept=".json,.csv,application/json,text/csv" className="text-[13px]" onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) pick(f); }} />
            {file && <p className="text-xs text-(--cms-muted)">{file.name}</p>}
            {pre?.ok && <p className="text-[13px]" role="status">{tr('estimates:EstimateLibraryCom.readyToImportGroupsScopes', { name: pre.summary.name, groups: pre.summary.groups, scopes: pre.summary.scopes, items: pre.summary.items })}</p>}
            {pre && !pre.ok && <div role="alert" className="cms-panel border-(--cms-danger) p-3 text-[13px]"><p className="font-semibold">{tr('estimates:msg.importProblems', { count: pre.errors.length })}</p><ul className="mt-1 max-h-48 list-disc overflow-y-auto ps-5">{pre.errors.slice(0, 50).map((e, i) => <li key={i}>{e.row ? tr('estimates:EstimateLibraryCom.row', { row: e.row }) : ''}{e.message}</li>)}</ul>{pre.errors.length > 50 && <p className="mt-1 text-(--cms-muted)">{tr('estimates:EstimateLibraryCom.andMore', { value: pre.errors.length - 50 })}</p>}</div>}
            <FormError message={act.error} />
        </Dialog>
    );
};

// Setup Library: reusable BOQ templates stored in PostgreSQL. The built-in template is protected by the server; copy it to customize.
const EstimateLibraryCom = () => {
    useLanguage();
    const { can } = usePermissions();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { toast, notify } = useLeadToast();
    const [search, setSearch] = useState(''); const q = useDebounced(search);
    const [type, setType] = useState('');
    const [archived, setArchived] = useState(false);
    const [dialog, setDialog] = useState(null);
    const fileRef = useRef(null);
    const { data, error, loading, reload } = useResource((signal) => estimateApi.templates({ status: archived ? 'archived' : 'active', search: q || undefined, type: type || undefined }, signal), [archived, q, type]);
    const act = useSubmit(() => {});
    const done = (m) => { notify(m); setDialog(null); reload(); };
    const run = (work, m) => act.run(async () => { await work(); done(m); });
    const use = (t) => navigate(rolePath(`/estimates/create?template=${t.id}`));
    const exportJson = (t) => act.run(async () => { const x = await estimateApi.exportTemplate(t.id); saveBlob(new Blob([JSON.stringify(x, null, 2)], { type: 'application/json' }), `${t.name.replace(/[^\w -]/g, '')}.json`); });
    const exportCsv = (t) => act.run(async () => saveBlob(await estimateApi.exportTemplateCsv(t.id), `${t.name.replace(/[^\w -]/g, '')}.csv`));
    const builtin = (data?.templates ?? []).filter((t) => t.is_builtin);
    const custom = (data?.templates ?? []).filter((t) => !t.is_builtin);
    const Card = ({ t }) => {
    useLanguage();
    return (
        <div className="cms-panel flex flex-col gap-2 p-4">
            <div className="flex items-start justify-between gap-2"><h3 className="text-sm font-bold text-(--cms-ink)">{t.name}</h3><TypeBadge builtin={t.is_builtin} /></div>
            <div className="flex flex-wrap items-center gap-2 text-xs">{t.category && <Badge tone="neutral">{t.category}</Badge>}<PricingBadge status={t.pricing_status} /><span className="text-(--cms-muted)">v{t.version}</span></div>
            <p className="text-[13px] text-(--cms-muted)">{t.description || tr('estimates:EstimateLibraryCom.noDescription')}</p>
            <p className="text-xs font-semibold text-(--cms-ink-2)">{tr('estimates:msg.templateCounts', { groups: t.groups, scopes: t.scopes, items: t.items })}{t.items_needing_pricing ? ` · ${tr('estimates:msg.needPricing', { count: t.items_needing_pricing })}` : ''}</p>
            {t.work_categories.length > 0 && <p className="text-xs text-(--cms-muted)">{tr('estimates:EstimateLibraryCom.includes')} {t.work_categories.slice(0, 4).join(' · ')}{t.work_categories.length > 4 ? ` · ${tr('common:msg.more', { count: t.work_categories.length - 4 })}` : ''}</p>}
            <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1 text-xs">
                {t.status === 'active' && (data.can_edit && can('estimates.manage')) && <Button text={tr('estimates:EstimateLibraryCom.useThisTemplate')} onClick={() => use(t)} />}
                <button type="button" className="text-primary hover:underline" onClick={() => setDialog({ type: 'view', t })}>{tr('estimates:EstimateLibraryCom.viewScopesAndItems')}</button>
                {(data.can_edit && can('estimates.manage')) && <button type="button" className="text-primary hover:underline" onClick={() => run(() => estimateApi.copyTemplate(t.id), tr('common:more.t452afd52'))}>{tr('estimates:EstimateLibraryCom.makeACopy')}</button>}
                {(data.can_edit && can('estimates.manage')) && !t.is_builtin && <button type="button" className="text-primary hover:underline" onClick={() => navigate(rolePath(`/estimates/library/${t.id}/edit`))}>{tr('common:shared.edit')}</button>}
                <button type="button" className="text-primary hover:underline" onClick={() => exportJson(t)}>{tr('common:shared.export')}</button><button type="button" className="text-primary hover:underline" onClick={() => exportCsv(t)}>{tr('estimates:EstimateLibraryCom.exportCsv')}</button>
                {(data.can_edit && can('estimates.manage')) && !t.is_builtin && <button type="button" className="text-primary hover:underline" onClick={() => run(() => estimateApi.templateStatus(t.id, t.status === 'active' ? 'archive' : 'restore'), t.status === 'active' ? tr('common:more.t6f8c18ab') : tr('common:more.td7361f35'))}>{t.status === 'active' ? tr('common:shared.archive') : tr('estimates:EstimateLibraryCom.restore')}</button>}
                {(data.can_edit && can('estimates.manage')) && !t.is_builtin && <button type="button" className="text-(--cms-danger) hover:underline" onClick={() => setDialog({ type: 'delete', t })}>{tr('common:shared.delete')}</button>}
            </div>
        </div>
    );
};
    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div><button type="button" onClick={() => navigate(rolePath('/estimates'))} className="mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold text-(--cms-muted) hover:text-(--cms-ink)"><FiArrowLeft size={14} className="rtl:-scale-x-100" /> {tr('common:shared.backToEstimates')}</button>
                    <p className="flex items-center gap-2 text-xs font-semibold text-(--cms-muted)"><FiBookOpen size={12} /> {tr('common:shared.preConstruction')}</p><h1 className="mt-1 text-(--cms-ink)">{tr('estimates:EstimateLibraryCom.setupLibrary')}</h1><p className="mt-1 text-[13px] text-(--cms-muted)">{tr('estimates:EstimateLibraryCom.readyMadeEstimateStructuresPick')}</p><PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" /></div>
                {(data?.can_edit && can('estimates.manage')) && <div className="flex flex-wrap gap-2"><input ref={fileRef} type="hidden" /><Button text={tr('common:shared.import')} variant="secondary" onClick={() => setDialog({ type: 'import' })} /><Button text={tr('estimates:EstimateLibraryCom.newTemplate')} onClick={() => setDialog({ type: 'new' })} /></div>}
            </div>
            <ol className="mb-4 grid gap-2 sm:grid-cols-3">{STEPS.map((s, i) => <li key={s} className="cms-panel flex items-center gap-3 px-3 py-2 text-[13px] font-semibold text-(--cms-ink-2)"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-xs text-(--cms-on-primary)">{i + 1}</span>{s}</li>)}</ol>
            <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-center">
                <label className="cms-field-control"><FiSearch size={14} className="shrink-0 text-(--cms-muted)" aria-hidden="true" /><input aria-label={tr('estimates:EstimateLibraryCom.searchTemplates')} placeholder={tr('estimates:EstimateLibraryCom.searchTemplates')} value={search} onChange={(e) => setSearch(e.target.value)} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" /></label>
                <FilterSelect ariaLabel={tr('common:more.tc1cb7dda')} value={type} onChange={setType} options={[{ value: '', label: tr('estimates:EstimateLibraryCom.allTemplates') }, { value: 'builtin', label: tr('estimates:EstimateLibraryCom.builtIn') }, { value: 'custom', label: tr('estimates:EstimateLibraryCom.custom') }]} />
                <label className="flex items-center gap-2 text-xs text-(--cms-muted)"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> {tr('estimates:EstimateLibraryCom.showArchived')}</label>
            </div>
            <FormError message={act.error} />
            {error ? <ErrorNotice message={error} onRetry={reload} /> : loading && !data ? <div className="cms-panel h-32 animate-pulse" aria-busy="true" /> : data && (
                <div className="flex flex-col gap-6">
                    {builtin.length > 0 && <section aria-label={tr('estimates:EstimateLibraryCom.builtInTemplates')}><h2 className="mb-2 text-sm font-semibold text-(--cms-ink)">{tr('estimates:EstimateLibraryCom.builtInTemplates')}</h2><div className="grid gap-3 lg:grid-cols-2">{builtin.map((t) => <Card key={t.id} t={t} />)}</div></section>}
                    <section aria-label={tr('estimates:EstimateLibraryCom.customTemplates')}><h2 className="mb-2 text-sm font-semibold text-(--cms-ink)">{tr('estimates:EstimateLibraryCom.customTemplates')}</h2>
                        {custom.length === 0 ? <EmptyPanel title={q || type ? tr('estimates:EstimateLibraryCom.noCustomTemplatesMatch') : tr('estimates:EstimateLibraryCom.noCustomTemplatesYet')}>{q || type ? tr('estimates:EstimateLibraryCom.tryClearingTheSearch') : tr('estimates:EstimateLibraryCom.makeACopyOfA')}</EmptyPanel> : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{custom.map((t) => <Card key={t.id} t={t} />)}</div>}</section>
                    {builtin.length === 0 && custom.length === 0 && (q || type) && <EmptyPanel title={tr('estimates:EstimateLibraryCom.noTemplatesMatch')}>{tr('estimates:EstimateLibraryCom.tryClearingTheSearch')}</EmptyPanel>}
                </div>
            )}
            {dialog?.type === 'new' && <NewDialog onClose={() => setDialog(null)} onCreated={(t) => navigate(rolePath(`/estimates/library/${t.id}/edit`))} />}
            {dialog?.type === 'view' && <ViewDialog id={dialog.t.id} onClose={() => setDialog(null)} onUse={use} />}
            {dialog?.type === 'import' && <ImportDialog onClose={() => setDialog(null)} onDone={(r) => done(tr('common:more.tf08323f3', { name: r.template.name, items: r.summary.items }))} />}
            {dialog?.type === 'delete' && <ConfirmDialog id="tpl-del" title={tr('estimates:EstimateLibraryCom.deleteTemplate')} confirmText={tr('common:more.tf6fdbe48')} busy={act.busy} error={act.error} onCancel={() => setDialog(null)} onConfirm={() => run(() => estimateApi.removeTemplate(dialog.t.id), tr('common:more.tc8fdb612'))}><p>{tr('common:shared.delete')} <strong>{dialog.t.name}</strong>{tr('estimates:EstimateLibraryCom.estimatesAlreadyCreatedFromIt')}</p></ConfirmDialog>}
        </div>
    );
};
export default EstimateLibraryCom;
