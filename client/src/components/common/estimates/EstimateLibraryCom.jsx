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

const STEPS = ['Pick a template', 'Use it to start an estimate', 'Edit, price and send'];

const NewDialog = ({ onClose, onCreated }) => {
    const [f, setF] = useState({ name: '', description: '', category: '' });
    const { busy, error, run } = useSubmit(onClose);
    const save = () => run(async () => { const r = await estimateApi.createTemplate({ ...f, data: { groups: [] } }); onCreated(r.template); });
    return (
        <Dialog id="tpl-new" title="New template" onClose={onClose} footer={(<><Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? 'Creating…' : 'Create and add scopes'} onClick={save} disabled={busy || !f.name.trim()} /></>)}>
            <Input label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={150} />
            <Input label="Category" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} maxLength={100} />
            <label className="text-xs font-semibold text-(--cms-ink-2)">Description<textarea rows={3} className={`${textareaClasses} mt-1.5 font-normal`} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={2000} /></label>
            <p className="text-[13px] text-(--cms-muted)">A blank template opens in the editor so you can add groups, scopes and items.</p>
            <FormError message={error} />
        </Dialog>
    );
};

const ViewDialog = ({ id, onClose, onUse }) => {
    const { data, error, loading, reload } = useResource((signal) => estimateApi.template(id, signal), [id]);
    const t = data?.template;
    return (
        <Dialog id="tpl-view" title={t?.name ?? 'Template'} wide onClose={onClose} footer={t && t.status === 'active' && <Button text="Use this template" onClick={() => onUse(t)} />}>
            {loading && <p className="text-(--cms-muted)">Loading…</p>}{error && <ErrorNotice message={error} onRetry={reload} />}
            {t && <>
                <div className="flex flex-wrap items-center gap-2"><TypeBadge builtin={t.is_builtin} />{t.category && <Badge tone="neutral">{t.category}</Badge>}<PricingBadge status={t.pricing_status} /><span className="text-xs text-(--cms-muted)">Version {t.version} · {t.groups} groups · {t.scopes} scopes · {t.items} items</span></div>
                {t.description && <p className="text-[13px]">{t.description}</p>}
                <TemplateTree data={t.data} canCost={t.data.groups.some((g) => g.scopes.some((s) => s.items.some((i) => i.cost_rate !== undefined)))} />
            </>}
        </Dialog>
    );
};

const ImportDialog = ({ onClose, onDone }) => {
    const [file, setFile] = useState(null);
    const [meta, setMeta] = useState({ name: '', category: '' });
    const [payload, setPayload] = useState(null);
    const [pre, setPre] = useState(null);
    const act = useSubmit(() => {});
    const pick = (f) => act.run(async () => {
        setPre(null);
        if (f.size > 1024 * 1024) throw new Error('The file is larger than 1 MB');
        const text = await f.text();
        const isCsv = /\.csv$/i.test(f.name) || f.type === 'text/csv';
        let body;
        if (isCsv) body = { format: 'csv', name: meta.name || f.name.replace(/\.csv$/i, ''), category: meta.category || undefined, csv: text };
        else { try { body = JSON.parse(text); } catch { throw new Error('That file is not valid JSON or CSV'); } if (meta.name) body.name = meta.name; }
        setFile(f); setPayload(body);
        setPre(await estimateApi.previewImport(body));
    });
    const commit = () => act.run(async () => { const r = await estimateApi.importTemplate(payload); onDone(r); });
    return (
        <Dialog id="tpl-import" title="Import template" wide onClose={onClose} footer={(<><Button text="Cancel" variant="secondary" onClick={onClose} disabled={act.busy} /><Button text={act.busy ? 'Working…' : 'Import template'} onClick={commit} disabled={act.busy || !pre?.ok} /></>)}>
            <p className="text-[13px] text-(--cms-muted)">Upload a template exported from this application (.json) or a CSV with the columns <code>group, scope, item_code, description, unit, quantity, selling_rate, cost_rate, specification, work_type, covers_codes</code>. Required: group, scope, description, unit. Maximum 1 MB. Nothing is saved until the preview shows no problems.</p>
            <div className="grid gap-3 sm:grid-cols-2"><Input label="Template name (CSV; optional for JSON)" value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} /><Input label="Category (optional)" value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value })} /></div>
            <input type="file" aria-label="Template file" accept=".json,.csv,application/json,text/csv" className="text-[13px]" onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) pick(f); }} />
            {file && <p className="text-xs text-(--cms-muted)">{file.name}</p>}
            {pre?.ok && <p className="text-[13px]" role="status">Ready to import “{pre.summary.name}”: {pre.summary.groups} groups, {pre.summary.scopes} scopes, {pre.summary.items} items.</p>}
            {pre && !pre.ok && <div role="alert" className="cms-panel border-(--cms-danger) p-3 text-[13px]"><p className="font-semibold">{pre.errors.length} problem{pre.errors.length === 1 ? '' : 's'} found — nothing was imported</p><ul className="mt-1 max-h-48 list-disc overflow-y-auto ps-5">{pre.errors.slice(0, 50).map((e, i) => <li key={i}>{e.row ? `Row ${e.row}: ` : ''}{e.message}</li>)}</ul>{pre.errors.length > 50 && <p className="mt-1 text-(--cms-muted)">…and {pre.errors.length - 50} more</p>}</div>}
            <FormError message={act.error} />
        </Dialog>
    );
};

// Setup Library: reusable BOQ templates stored in PostgreSQL. The built-in template is protected by the server; copy it to customize.
const EstimateLibraryCom = () => {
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
    const Card = ({ t }) => (
        <div className="cms-panel flex flex-col gap-2 p-4">
            <div className="flex items-start justify-between gap-2"><h3 className="text-sm font-bold text-(--cms-ink)">{t.name}</h3><TypeBadge builtin={t.is_builtin} /></div>
            <div className="flex flex-wrap items-center gap-2 text-xs">{t.category && <Badge tone="neutral">{t.category}</Badge>}<PricingBadge status={t.pricing_status} /><span className="text-(--cms-muted)">v{t.version}</span></div>
            <p className="text-[13px] text-(--cms-muted)">{t.description || 'No description'}</p>
            <p className="text-xs font-semibold text-(--cms-ink-2)">{t.groups} groups · {t.scopes} scopes of work · {t.items} items{t.items_needing_pricing ? ` · ${t.items_needing_pricing} need pricing` : ''}</p>
            {t.work_categories.length > 0 && <p className="text-xs text-(--cms-muted)">Includes: {t.work_categories.slice(0, 4).join(' · ')}{t.work_categories.length > 4 ? ` · +${t.work_categories.length - 4} more` : ''}</p>}
            <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1 text-xs">
                {t.status === 'active' && (data.can_edit && can('estimates.manage')) && <Button text="Use this template" onClick={() => use(t)} />}
                <button type="button" className="text-primary hover:underline" onClick={() => setDialog({ type: 'view', t })}>View scopes and items</button>
                {(data.can_edit && can('estimates.manage')) && <button type="button" className="text-primary hover:underline" onClick={() => run(() => estimateApi.copyTemplate(t.id), 'Copy created — find it under Custom templates')}>Make a Copy</button>}
                {(data.can_edit && can('estimates.manage')) && !t.is_builtin && <button type="button" className="text-primary hover:underline" onClick={() => navigate(rolePath(`/estimates/library/${t.id}/edit`))}>Edit</button>}
                <button type="button" className="text-primary hover:underline" onClick={() => exportJson(t)}>Export</button><button type="button" className="text-primary hover:underline" onClick={() => exportCsv(t)}>Export CSV</button>
                {(data.can_edit && can('estimates.manage')) && !t.is_builtin && <button type="button" className="text-primary hover:underline" onClick={() => run(() => estimateApi.templateStatus(t.id, t.status === 'active' ? 'archive' : 'restore'), t.status === 'active' ? 'Template archived' : 'Template restored')}>{t.status === 'active' ? 'Archive' : 'Restore'}</button>}
                {(data.can_edit && can('estimates.manage')) && !t.is_builtin && <button type="button" className="text-(--cms-danger) hover:underline" onClick={() => setDialog({ type: 'delete', t })}>Delete</button>}
            </div>
        </div>
    );
    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div><button type="button" onClick={() => navigate(rolePath('/estimates'))} className="mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold text-(--cms-muted) hover:text-(--cms-ink)"><FiArrowLeft size={14} /> Back to estimates</button>
                    <p className="flex items-center gap-2 text-xs font-semibold text-(--cms-muted)"><FiBookOpen size={12} /> Pre-construction</p><h1 className="mt-1 text-(--cms-ink)">Setup Library</h1><p className="mt-1 text-[13px] text-(--cms-muted)">Ready-made estimate structures. Pick one to start an estimate instead of typing every item.</p><PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" /></div>
                {(data?.can_edit && can('estimates.manage')) && <div className="flex flex-wrap gap-2"><input ref={fileRef} type="hidden" /><Button text="Import" variant="secondary" onClick={() => setDialog({ type: 'import' })} /><Button text="New template" onClick={() => setDialog({ type: 'new' })} /></div>}
            </div>
            <ol className="mb-4 grid gap-2 sm:grid-cols-3">{STEPS.map((s, i) => <li key={s} className="cms-panel flex items-center gap-3 px-3 py-2 text-[13px] font-semibold text-(--cms-ink-2)"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-xs text-(--cms-on-primary)">{i + 1}</span>{s}</li>)}</ol>
            <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-center">
                <label className="cms-field-control"><FiSearch size={14} className="shrink-0 text-(--cms-muted)" aria-hidden="true" /><input aria-label="Search templates" placeholder="Search templates" value={search} onChange={(e) => setSearch(e.target.value)} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" /></label>
                <FilterSelect ariaLabel="Template type" value={type} onChange={setType} options={[{ value: '', label: 'All templates' }, { value: 'builtin', label: 'Built-in' }, { value: 'custom', label: 'Custom' }]} />
                <label className="flex items-center gap-2 text-xs text-(--cms-muted)"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Show archived</label>
            </div>
            <FormError message={act.error} />
            {error ? <ErrorNotice message={error} onRetry={reload} /> : loading && !data ? <div className="cms-panel h-32 animate-pulse" aria-busy="true" /> : data && (
                <div className="flex flex-col gap-6">
                    {builtin.length > 0 && <section aria-label="Built-in templates"><h2 className="mb-2 text-sm font-semibold text-(--cms-ink)">Built-in templates</h2><div className="grid gap-3 lg:grid-cols-2">{builtin.map((t) => <Card key={t.id} t={t} />)}</div></section>}
                    <section aria-label="Custom templates"><h2 className="mb-2 text-sm font-semibold text-(--cms-ink)">Custom templates</h2>
                        {custom.length === 0 ? <EmptyPanel title={q || type ? 'No custom templates match' : 'No custom templates yet'}>{q || type ? 'Try clearing the search.' : 'Make a copy of a built-in template, save an estimate BOQ as a template, import a file or create a new template.'}</EmptyPanel> : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{custom.map((t) => <Card key={t.id} t={t} />)}</div>}</section>
                    {builtin.length === 0 && custom.length === 0 && (q || type) && <EmptyPanel title="No templates match">Try clearing the search.</EmptyPanel>}
                </div>
            )}
            {dialog?.type === 'new' && <NewDialog onClose={() => setDialog(null)} onCreated={(t) => navigate(rolePath(`/estimates/library/${t.id}/edit`))} />}
            {dialog?.type === 'view' && <ViewDialog id={dialog.t.id} onClose={() => setDialog(null)} onUse={use} />}
            {dialog?.type === 'import' && <ImportDialog onClose={() => setDialog(null)} onDone={(r) => done(`Imported ${r.template.name}: ${r.summary.items} items`)} />}
            {dialog?.type === 'delete' && <ConfirmDialog id="tpl-del" title="Delete template" confirmText="Delete" busy={act.busy} error={act.error} onCancel={() => setDialog(null)} onConfirm={() => run(() => estimateApi.removeTemplate(dialog.t.id), 'Template deleted')}><p>Delete <strong>{dialog.t.name}</strong>? Estimates already created from it are not affected.</p></ConfirmDialog>}
        </div>
    );
};
export default EstimateLibraryCom;
