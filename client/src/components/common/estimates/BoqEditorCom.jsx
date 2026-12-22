import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { FiArrowLeft, FiCopy, FiEdit2, FiPlus, FiTrash2, FiChevronUp, FiChevronDown, FiChevronRight } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { PersonaLine } from '../RolePersona';
import { useRolePath } from '../roleContext';
import { useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Badge, ConfirmDialog, EmptyPanel, ErrorNotice, FormError, SelectField, StatCard } from '../projects/projectUi';
import { estimateApi } from './estimateApi';
import { ACTION_LABELS, INR, NEEDS_NOTE, cap, statusTone } from './estimateFormat';
import { workTypeLabel } from './estimateFormat';
import { ActionDialog, ConvertDialog, DecisionDialog, GroupDialog, ItemDialog, RevisionDialog, ScopeDialog } from './BoqDialogs';
import QuotationPreviewDialog from './QuotationPreviewDialog';
import { usePermissions } from '../permissions/permissionContext';

const TABS = ['BOQ', 'Scope of Work', 'Revisions', 'Payment Schedule', 'Drawings'];
const Skeleton = () => <div className="space-y-2 p-4" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="h-10 animate-pulse rounded bg-(--cms-hover)" />)}</div>;

const Schedule = ({ id, plan, editable, onSaved }) => {
    const [rows, setRows] = useState(() => plan.items.map((m) => ({ title: m.title, kind: m.kind, percent: m.percent ?? '', amount: m.kind === 'fixed' ? m.amount : '', due_condition: m.due_condition ?? '', due_date: m.due_date ?? '' })));
    const { busy, error, run } = useSubmit(() => {});
    const patch = (i, k, val) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: val } : r)));
    const save = () => run(async () => { await estimateApi.saveSchedule(id, rows.map((r) => ({ title: r.title, kind: r.kind, ...(r.kind === 'percent' ? { percent: Number(r.percent) } : { amount: Number(r.amount) }), due_condition: r.due_condition || undefined, due_date: r.due_date || undefined }))); onSaved('Payment schedule saved'); });
    return (
        <div className="cms-panel flex flex-col gap-3 p-4">
            <p className="text-[13px] text-(--cms-muted)">A payment plan only. Saving it never creates an invoice, receipt or income entry. Contract total {INR(plan.contract_total)} · scheduled {INR(plan.scheduled_total)} · unscheduled {INR(plan.unscheduled)}.</p>
            {rows.length === 0 && <p className="text-[13px] text-(--cms-muted)">No milestones defined.</p>}
            {rows.map((r, i) => (
                <div key={i} className="grid grid-cols-12 items-end gap-2">
                    <div className="col-span-12 sm:col-span-3"><Input aria-label="Milestone" placeholder="Milestone" value={r.title} disabled={!editable} onChange={(e) => patch(i, 'title', e.target.value)} /></div>
                    <div className="col-span-4 sm:col-span-2"><SelectField label="" ariaLabel="Type" value={r.kind} disabled={!editable} onChange={(x) => patch(i, 'kind', x)} options={[{ value: 'percent', label: '%' }, { value: 'fixed', label: '₹ fixed' }]} /></div>
                    <div className="col-span-4 sm:col-span-2">{r.kind === 'percent' ? <Input aria-label="Percent" type="number" step="0.01" min="0" max="100" value={r.percent} disabled={!editable} onChange={(e) => patch(i, 'percent', e.target.value)} /> : <Input aria-label="Amount" type="number" step="0.01" min="0" value={r.amount} disabled={!editable} onChange={(e) => patch(i, 'amount', e.target.value)} />}</div>
                    <div className="col-span-4 sm:col-span-2"><Input aria-label="Due date" type="date" value={r.due_date} disabled={!editable} onChange={(e) => patch(i, 'due_date', e.target.value)} /></div>
                    <div className="col-span-11 sm:col-span-2"><Input aria-label="Condition" placeholder="Due condition" value={r.due_condition} disabled={!editable} onChange={(e) => patch(i, 'due_condition', e.target.value)} /></div>
                    {editable && <button type="button" aria-label="Remove milestone" className="col-span-1 pb-3 text-(--cms-muted) hover:text-(--cms-danger)" onClick={() => setRows(rows.filter((_, j) => j !== i))}><FiTrash2 size={16} /></button>}
                </div>
            ))}
            {editable && <div className="flex gap-2"><Button text="Add milestone" variant="secondary" icon={FiPlus} onClick={() => setRows([...rows, { title: '', kind: 'percent', percent: '', amount: '', due_condition: '', due_date: '' }])} /><Button text={busy ? 'Saving…' : 'Save schedule'} onClick={save} disabled={busy} /></div>}
            <FormError message={error} />
        </div>
    );
};

const Drawings = ({ id, canEdit, notify }) => {
    const est = useResource((signal) => estimateApi.get(id, signal), [id]);
    const act = useSubmit(() => est.reload());
    const open = (a) => act.run(async () => { window.open(URL.createObjectURL(await estimateApi.drawing(id, a.id)), '_blank', 'noopener'); });
    const list = est.data?.estimate?.attachments ?? est.data?.attachments ?? [];
    return (
        <div className="cms-panel flex flex-col gap-3 p-4">
            {est.error && <ErrorNotice message={est.error} onRetry={est.reload} />}
            {est.data && list.length === 0 && <p className="text-[13px] text-(--cms-muted)">No drawings attached.</p>}
            <ul className="divide-y divide-(--cms-line)">{list.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 py-2 text-[13px]"><button type="button" className="min-w-0 truncate text-primary hover:underline" onClick={() => open(a)}>{a.file_name ?? a.name}</button>
                    {canEdit && <button type="button" aria-label="Remove drawing" className="text-(--cms-muted) hover:text-(--cms-danger)" onClick={() => act.run(async () => { await estimateApi.removeDrawing(id, a.id); notify('Drawing removed'); })}><FiTrash2 size={15} /></button>}</li>))}</ul>
            {canEdit && <label className="text-xs font-semibold text-(--cms-ink-2)">Attach a drawing (PDF or image)<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" className="mt-1.5 block text-[13px]" onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) act.run(async () => { await estimateApi.uploadDrawing(id, f); notify('Drawing attached'); }); }} /></label>}
            <FormError message={act.error} />
        </div>
    );
};

// The BOQ editor. Totals, margins and the lifecycle come from the server; nothing is computed or stored in the browser.
const BoqEditorCom = () => {
    const { can } = usePermissions();
    const { estimateId } = useParams();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { state } = useLocation();
    const { toast, notify } = useLeadToast();
    const [tab, setTab] = useState('BOQ');
    const [dialog, setDialog] = useState(null);
    const boq = useResource((signal) => estimateApi.boq(estimateId, signal), [estimateId]);
    const head = useResource((signal) => estimateApi.get(estimateId, signal), [estimateId]);
    const ready = useResource((signal) => estimateApi.readiness(estimateId, signal), [estimateId]);
    const act = useSubmit(() => {});
    const [draft, setDraft] = useState({});
    const [filter, setFilter] = useState({ q: '', group: '', incomplete: false });
    const [open, setOpen] = useState({});
    const dirty = Object.keys(draft).length;
    useEffect(() => {
        if (!dirty) return undefined;
        const warn = (ev) => { ev.preventDefault(); ev.returnValue = ''; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dirty]);
    const d = boq.data; const e = head.data?.estimate;
    const refresh = (message) => { if (message) notify(message); boq.reload(); head.reload(); ready.reload(); setDialog(null); };
    const leave = (to) => { if (dirty && !window.confirm('You have unsaved quantity or rate changes. Leave without saving?')) return; navigate(rolePath(to)); };
    const setCell = (it, k, val) => setDraft((c) => { const row = { ...(c[it.id] ?? {}), [k]: val }; return { ...c, [it.id]: row }; });
    const saveDraft = () => act.run(async () => {
        const items = Object.entries(draft).map(([id, row]) => ({ id: Number(id), ...Object.fromEntries(Object.entries(row).filter(([, x]) => x !== '' && x !== undefined).map(([k, x]) => [k, Number(x)])) })).filter((r) => Object.keys(r).length > 1);
        if (items.length) await estimateApi.bulkItems(estimateId, items, d.estimate.version);
        setDraft({}); refresh(`Saved changes to ${items.length} item${items.length === 1 ? '' : 's'}`);
    });
    const edit = d?.estimate.editable && (d.can_edit && can('estimates.manage'));
    const cost = d?.can_see_cost;
    const doAction = (a) => (NEEDS_NOTE.has(a) ? setDialog({ type: 'action', a }) : act.run(async () => { await estimateApi.action(estimateId, a); refresh(`${ACTION_LABELS[a]} done`); }));
    const call = (work, message) => act.run(async () => { await work(); refresh(message); });
    const sum = d?.summary;
    const missing = (it) => Boolean(it.needs_quantity || it.needs_selling || (cost && it.needs_cost));
    const cell = (it, k, flag) => {
        const edited = draft[it.id]?.[k];
        const value = edited ?? (it[flag] ? '' : it[k]);
        if (!edit) return it[flag] ? <span className="text-(--cms-muted)">Not set</span> : <span className="tabular-nums">{k === 'quantity' ? it[k] : INR(it[k])}</span>;
        return <input type="number" min="0" step={k === 'quantity' ? '0.001' : '0.01'} inputMode="decimal" aria-label={`${it.item_code ?? it.description} ${k.replace('_', ' ')}`} placeholder={it[flag] ? 'Enter' : ''} value={value} onChange={(ev) => setCell(it, k, ev.target.value)} className={`w-24 rounded border bg-transparent px-2 py-1 text-right tabular-nums ${it[flag] && edited === undefined ? 'border-(--cms-warning)' : 'border-(--cms-line)'}`} />;
    };
    const matches = (it) => (!filter.incomplete || missing(it)) && (!filter.q || `${it.item_code ?? ''} ${it.description}`.toLowerCase().includes(filter.q.trim().toLowerCase()));

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                <div className="min-w-0">
                    <button type="button" onClick={() => leave('/estimates')} className="mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold text-(--cms-muted) hover:text-(--cms-ink)"><FiArrowLeft size={14} /> Back to estimates</button>
                    <h1 className="text-(--cms-ink)">{e ? `${e.estimate_no} · ${e.project_name}` : 'BOQ editor'}</h1>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-(--cms-muted)">{e && <><Badge tone={statusTone(e.status)}>{cap(e.status)}</Badge><span>{e.client_name}</span>{d?.estimate.frozen && <Badge tone="purple">BOQ frozen</Badge>}{e.project_id && <button type="button" className="text-primary hover:underline" onClick={() => navigate(rolePath(`/projects/${e.project_id}`))}>Open project</button>}{d?.estimate.frozen && e.project_id && <button type="button" className="text-primary hover:underline" onClick={() => navigate(rolePath(`/projects/${e.project_id}/boq-tracker`))}>BOQ tracker</button>}</>}</div>
                    <PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" />
                </div>
                {d && (
                    <div className="flex flex-wrap gap-2">
                        <Button text="Quotation preview" variant="secondary" onClick={() => setDialog({ type: 'preview' })} />
                        {(d.can_edit && can('estimates.manage')) && <Button text="Save as template" variant="secondary" onClick={() => setDialog({ type: 'template' })} />}
                        {(head.data?.actions ?? []).map((a) => <Button key={a} text={ACTION_LABELS[a]} variant={['cancel', 'reject'].includes(a) ? 'secondary' : 'primary'} onClick={() => doAction(a)} disabled={act.busy || dirty > 0 || (['send', 'approve'].includes(a) && ready.data && !ready.data.ready)} title={dirty > 0 ? 'Save your changes first' : ['send', 'approve'].includes(a) && ready.data && !ready.data.ready ? 'Fix the readiness problems first' : undefined} />)}
                        {e?.status === 'approved' && head.data?.can_approve && <Button text="Convert to project" onClick={() => setDialog({ type: 'convert' })} />}
                    </div>
                )}
            </div>
            {(state?.warn) && <FormError message={`A drawing could not be attached: ${state.warn}`} />}
            <FormError message={act.error} />
            {boq.error ? <ErrorNotice message={boq.error} onRetry={boq.reload} /> : boq.loading && !d ? <Skeleton /> : d && (
                <>
                    <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
                        <StatCard label="Quoted total" value={INR(sum.quoted_total)} />
                        {cost && <StatCard label="Cost budget" value={INR(sum.cost_budget)} />}
                        {cost && <StatCard label="Estimated margin" value={INR(sum.estimated_margin)} />}
                        {cost && <StatCard label="Margin %" value={`${sum.margin_pct}%`} />}
                        <StatCard label="Total scopes" value={sum.scope_count} />
                        <StatCard label="Total items" value={sum.item_count} />
                        <StatCard label="Pending revisions" value={sum.pending_revisions} />
                    </div>
                    <p className="mb-3 text-xs text-(--cms-muted)">Tax {INR(sum.tax_total)} · Grand total {INR(sum.grand_total)}{cost ? ' · Margin is calculated on the pre-tax quoted total.' : ''}{d.estimate.frozen ? ' · The approved BOQ is frozen; changes go through revisions.' : !d.estimate.editable ? ' · The BOQ is locked in this status.' : ''}</p>
                    {sum.pricing && (
                        <div className="cms-panel mb-3 flex flex-col gap-2 p-3 text-[13px]" aria-label="Pricing completeness">
                            <div className="flex flex-wrap items-center gap-x-5 gap-y-1"><span className="font-bold text-(--cms-ink)">Pricing completeness {sum.pricing.completeness_pct}%</span><span>Total {sum.pricing.total_items}</span><span>Fully priced {sum.pricing.fully_priced}</span><span>Needs pricing {sum.pricing.needs_pricing}</span>
                                {sum.pricing.needs_pricing > 0 && <span className="text-xs text-(--cms-muted)">Missing: quantity {sum.pricing.missing_quantity} · selling rate {sum.pricing.missing_selling_rate}{cost ? ` · cost rate ${sum.pricing.missing_cost_rate}` : ''}</span>}</div>
                            <div className="h-1.5 overflow-hidden rounded bg-(--cms-hover)"><div className="h-full bg-primary" style={{ width: `${sum.pricing.completeness_pct}%` }} /></div>
                            {e?.source_template_name && <p className="text-xs text-(--cms-muted)">Created from template “{e.source_template_name}” (version {e.source_template_version}). This estimate is an independent copy.</p>}
                        </div>
                    )}
                    {ready.data && (
                        <div className="cms-panel mb-3 p-3 text-[13px]" role="region" aria-label="Quotation readiness">
                            <p className="font-bold text-(--cms-ink)">{ready.data.ready ? 'Ready for quotation' : `Not ready for quotation — ${ready.data.blocking.length} problem${ready.data.blocking.length === 1 ? '' : 's'} to fix before sending or approving`}</p>
                            {!ready.data.ready && <p className="text-xs text-(--cms-muted)">Drafts always save. Only sending and approval are held back.</p>}
                            {ready.data.blocking.length > 0 && <ul className="mt-1 max-h-40 list-disc overflow-y-auto ps-5">{ready.data.blocking.slice(0, 30).map((m, i) => <li key={i}>{m.message}</li>)}{ready.data.blocking.length > 30 && <li className="list-none text-(--cms-muted)">…and {ready.data.blocking.length - 30} more</li>}</ul>}
                            {ready.data.warnings.length > 0 && <details className="mt-1"><summary className="cursor-pointer text-(--cms-muted)">{ready.data.warnings.length} suggestion{ready.data.warnings.length === 1 ? '' : 's'}</summary><ul className="list-disc ps-5">{ready.data.warnings.slice(0, 30).map((m, i) => <li key={i}>{m.message}</li>)}</ul></details>}
                        </div>
                    )}
                    <div className="mb-3 flex flex-wrap gap-2" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} type="button" onClick={() => setTab(t)} className={`rounded-md px-3 py-1.5 text-[13px] font-semibold ${tab === t ? 'bg-primary text-(--cms-on-primary)' : 'cms-panel text-(--cms-ink-2)'}`}>{t}{t === 'Revisions' && sum.pending_revisions ? ` (${sum.pending_revisions})` : ''}</button>)}</div>

                    {tab === 'BOQ' && (
                        <div className="flex flex-col gap-4">
                            <div className="flex flex-wrap items-center gap-2 text-[13px]">
                                {edit && <Button text="Add group" icon={FiPlus} onClick={() => setDialog({ type: 'group' })} />}
                                <input aria-label="Search BOQ items" placeholder="Search code or description" value={filter.q} onChange={(ev) => setFilter({ ...filter, q: ev.target.value })} className="cms-field-control min-w-0 flex-1 basis-48 bg-transparent px-3 py-2" />
                                <select aria-label="Filter by group" value={filter.group} onChange={(ev) => setFilter({ ...filter, group: ev.target.value })} className="cms-field-control max-w-full bg-transparent px-2 py-2"><option value="">All groups</option>{d.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
                                <label className="flex items-center gap-1.5"><input type="checkbox" checked={filter.incomplete} onChange={(ev) => setFilter({ ...filter, incomplete: ev.target.checked })} /> Incomplete only</label>
                                <button type="button" className="text-primary hover:underline" onClick={() => setOpen(Object.fromEntries(d.groups.flatMap((g) => g.scopes.map((x) => [x.id, true]))))}>Expand all</button>
                                <button type="button" className="text-primary hover:underline" onClick={() => setOpen(Object.fromEntries(d.groups.flatMap((g) => g.scopes.map((x) => [x.id, false]))))}>Collapse all</button>
                            </div>
                            {dirty > 0 && <div className="cms-panel sticky top-2 z-10 flex flex-wrap items-center justify-between gap-2 border-primary p-3 text-[13px]" role="status"><span>{dirty} item{dirty === 1 ? '' : 's'} with unsaved changes</span><div className="flex gap-2"><Button text="Discard" variant="secondary" onClick={() => setDraft({})} disabled={act.busy} /><Button text={act.busy ? 'Saving…' : 'Save changes'} onClick={saveDraft} disabled={act.busy} /></div></div>}
                            {d.groups.length === 0 && <EmptyPanel title="No BOQ yet">{edit ? 'Add a group, then a scope of work, then items.' : 'This estimate has no BOQ items.'}</EmptyPanel>}
                            {d.groups.filter((g) => !filter.group || String(g.id) === filter.group).map((g) => (
                                <section key={g.id} className="cms-panel overflow-hidden">
                                    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-(--cms-line) px-4 py-3"><h2 className="text-sm font-bold text-(--cms-ink)">{g.name} <span className="font-normal text-(--cms-muted)">· {INR(g.totals.quoted_total)}</span></h2>
                                        {edit && <div className="flex gap-2"><Button text="Add scope" variant="secondary" icon={FiPlus} onClick={() => setDialog({ type: 'scope', groupId: g.id })} /><button type="button" aria-label={`Rename ${g.name}`} className="text-(--cms-muted) hover:text-(--cms-ink)" onClick={() => setDialog({ type: 'group', group: g })}><FiEdit2 size={15} /></button><button type="button" aria-label={`Delete ${g.name}`} className="text-(--cms-muted) hover:text-(--cms-danger)" onClick={() => setDialog({ type: 'del', kind: 'group', row: g })}><FiTrash2 size={15} /></button></div>}</header>
                                    {g.scopes.length === 0 && <p className="px-4 py-3 text-[13px] text-(--cms-muted)">No scopes in this group.</p>}
                                    {g.scopes.map((s0) => { const s = { ...s0, items: s0.items.filter(matches) }; const hidden = (filter.q || filter.incomplete) && s.items.length === 0; if (hidden) return null; const isOpen = open[s.id] ?? (sum.item_count <= 30 || Boolean(filter.q || filter.incomplete)); return (
                                        <div key={s.id} className="border-b border-(--cms-line) last:border-0">
                                            <div className="flex flex-wrap items-center justify-between gap-2 bg-(--cms-hover) px-4 py-2"><h3 className="text-[13px] font-semibold text-(--cms-ink)"><button type="button" aria-expanded={isOpen} aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${s.title}`} className="me-1 align-middle text-(--cms-muted)" onClick={() => setOpen({ ...open, [s.id]: !isOpen })}>{isOpen ? <FiChevronDown size={15} /> : <FiChevronRight size={15} />}</button>{s.title} <span className="font-normal text-(--cms-muted)">· subtotal {INR(s.totals.quoted_total)}{cost ? ` · cost ${INR(s.totals.cost_budget)}` : ''}</span></h3>
                                                <div className="flex gap-2">{edit && <Button text="Add item" variant="secondary" icon={FiPlus} onClick={() => setDialog({ type: 'item', scopeId: s.id })} />}
                                                    {edit && <button type="button" aria-label={`Edit ${s.title}`} className="text-(--cms-muted) hover:text-(--cms-ink)" onClick={() => setDialog({ type: 'scope', scope: s })}><FiEdit2 size={15} /></button>}
                                                    {d.estimate.frozen && (d.can_edit && can('estimates.manage')) && e.project_id && <button type="button" className="text-xs text-primary hover:underline" onClick={() => setDialog({ type: 'scope', scope: s, phaseOnly: true })}>Link phase</button>}
                                                    {edit && <button type="button" aria-label={`Delete ${s.title}`} className="text-(--cms-muted) hover:text-(--cms-danger)" onClick={() => setDialog({ type: 'del', kind: 'scope', row: s })}><FiTrash2 size={15} /></button>}</div></div>
                                            {!isOpen ? null : s.items.length === 0 ? <p className="px-4 py-3 text-[13px] text-(--cms-muted)">No items in this scope.</p> : (
                                                <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-[13px]">
                                                    <thead><tr className="text-xs text-(--cms-muted)"><th className="px-4 py-2">Item</th><th className="px-2 py-2">Qty</th><th className="px-2 py-2 text-right">Selling rate</th><th className="px-2 py-2 text-right">Selling amount</th>{cost && <th className="px-2 py-2 text-right">Cost rate / amount</th>}<th className="px-2 py-2 text-right">Tax</th><th className="px-4 py-2 text-right">Actions</th></tr></thead>
                                                    <tbody>{s.items.map((it) => (
                                                        <tr key={it.id} className="border-t border-(--cms-line)">
                                                            <td className="px-4 py-2"><span className="font-semibold text-(--cms-ink)">{it.description}</span>{it.item_code && <span className="ml-2 text-xs text-(--cms-muted)">{it.item_code}</span>}{it.work_type && <span className="ml-2 text-xs text-(--cms-muted)">{workTypeLabel(it.work_type)}</span>}{missing(it) && <Badge tone="warning">Needs pricing</Badge>}</td>
                                                            <td className="px-2 py-2 whitespace-nowrap">{cell(it, 'quantity', 'needs_quantity')} {it.unit}</td><td className="px-2 py-2 text-right">{cell(it, 'selling_rate', 'needs_selling')}</td><td className="px-2 py-2 text-right tabular-nums">{it.needs_quantity || it.needs_selling ? '—' : INR(it.selling_amount)}</td>{cost && <td className="px-2 py-2 text-right"><div className="flex flex-col items-end">{cell(it, 'cost_rate', 'needs_cost')}<span className="text-xs tabular-nums text-(--cms-muted)">{it.needs_quantity || it.needs_cost ? '—' : INR(it.cost_amount)}</span></div></td>}<td className="px-2 py-2 text-right tabular-nums">{INR(it.tax_amount)}</td>
                                                            <td className="px-4 py-2"><div className="flex justify-end gap-2 text-(--cms-muted)">
                                                                {edit && <><button type="button" aria-label="Move up" onClick={() => call(() => estimateApi.moveItem(estimateId, it.id, 'up'))}><FiChevronUp size={15} /></button><button type="button" aria-label="Move down" onClick={() => call(() => estimateApi.moveItem(estimateId, it.id, 'down'))}><FiChevronDown size={15} /></button><button type="button" aria-label="Duplicate item" onClick={() => call(() => estimateApi.duplicateItem(estimateId, it.id), 'Item duplicated')}><FiCopy size={15} /></button><button type="button" aria-label="Edit item" onClick={() => setDialog({ type: 'item', item: it })}><FiEdit2 size={15} /></button><button type="button" aria-label="Delete item" className="hover:text-(--cms-danger)" onClick={() => setDialog({ type: 'del', kind: 'item', row: it })}><FiTrash2 size={15} /></button></>}
                                                                {d.estimate.frozen && (d.can_edit && can('estimates.manage')) && <button type="button" className="text-xs text-primary hover:underline" onClick={() => setDialog({ type: 'revise', item: it })}>Propose revision</button>}
                                                            </div></td>
                                                        </tr>))}</tbody></table></div>)}
                                        </div>); })}
                                </section>))}
                        </div>
                    )}

                    {tab === 'Scope of Work' && (
                        <div className="flex flex-col gap-3">
                            {d.groups.flatMap((g) => g.scopes).length === 0 && <EmptyPanel title="No scopes yet">Add scopes in the BOQ tab to describe inclusions, exclusions and assumptions.</EmptyPanel>}
                            {d.groups.flatMap((g) => g.scopes.map((s) => ({ ...s, group: g.name }))).map((s) => (
                                <div key={s.id} className="cms-panel p-4 text-[13px]"><h3 className="font-bold text-(--cms-ink)">{s.group} — {s.title}</h3>
                                    {[['Description', s.description], ['Specifications', s.specifications], ['Inclusions', s.inclusions], ['Exclusions', s.exclusions], ['Assumptions', s.assumptions], ['Internal notes', s.notes]].map(([k, val]) => val && <p key={k} className="mt-1 whitespace-pre-wrap"><span className="font-semibold">{k}: </span>{val}</p>)}
                                    {!s.description && !s.inclusions && !s.exclusions && !s.assumptions && <p className="mt-1 text-(--cms-muted)">No scope text written yet.</p>}</div>))}
                        </div>
                    )}

                    {tab === 'Revisions' && (
                        <div className="cms-panel overflow-hidden">
                            {d.revisions.length === 0 ? <EmptyPanel title="No revisions">{d.estimate.frozen ? 'Propose a revision from an item in the BOQ tab.' : 'Revisions can be proposed once the BOQ is frozen at conversion.'}</EmptyPanel> : (
                                <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-[13px]"><thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-4 py-2">Rev</th><th className="px-2 py-2">Item</th><th className="px-2 py-2">Change</th><th className="px-2 py-2 text-right">Commercial</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">Change order</th><th className="px-4 py-2" /></tr></thead>
                                    <tbody>{d.revisions.map((r) => (
                                        <tr key={r.id} className="border-b border-(--cms-line) last:border-0"><td className="px-4 py-2 font-semibold">REV-{r.rev_no}</td><td className="px-2 py-2">{r.item_label}<p className="text-xs text-(--cms-muted)">{r.reason}</p></td><td className="px-2 py-2">{r.prev_quantity} × {INR(r.prev_selling_rate)} → {r.new_quantity} × {INR(r.new_selling_rate)}</td><td className="px-2 py-2 text-right tabular-nums">{INR(r.commercial_impact)}</td><td className="px-2 py-2"><Badge tone={statusTone(r.status)}>{cap(r.status)}</Badge></td><td className="px-2 py-2">{r.change_order_ref ?? '—'}</td>
                                            <td className="px-4 py-2 text-right">{r.status === 'proposed' && head.data?.can_approve && <Button text="Decide" variant="secondary" onClick={() => setDialog({ type: 'decide', rev: r })} />}</td></tr>))}</tbody></table></div>)}
                        </div>
                    )}

                    {tab === 'Payment Schedule' && <Schedule key={JSON.stringify(d.payment_schedule.items)} id={estimateId} plan={d.payment_schedule} editable={(d.can_edit && can('estimates.manage')) && ['draft', 'revision_requested', 'submitted', 'approved'].includes(e?.status) && !d.estimate.frozen} onSaved={refresh} />}
                    {tab === 'Drawings' && <Drawings id={estimateId} canEdit={(d.can_edit && can('estimates.manage'))} notify={notify} />}
                </>
            )}

            {dialog?.type === 'group' && <GroupDialog estimateId={estimateId} group={dialog.group} onClose={() => setDialog(null)} onSaved={() => refresh('Group saved')} />}
            {dialog?.type === 'scope' && <ScopeDialog estimateId={estimateId} scope={dialog.scope} groupId={dialog.groupId} phaseOnly={dialog.phaseOnly} linkedProject={e?.project_id} onClose={() => setDialog(null)} onSaved={() => refresh('Scope saved')} />}
            {dialog?.type === 'item' && <ItemDialog estimateId={estimateId} item={dialog.item} scopeId={dialog.scopeId} units={d.units} canCost={cost} onClose={() => setDialog(null)} onSaved={() => refresh('Item saved')} />}
            {dialog?.type === 'revise' && <RevisionDialog estimateId={estimateId} item={dialog.item} canCost={cost} onClose={() => setDialog(null)} onSaved={() => refresh('Revision proposed')} />}
            {dialog?.type === 'decide' && <DecisionDialog estimateId={estimateId} revision={dialog.rev} projectId={e?.project_id} onClose={() => setDialog(null)} onSaved={() => refresh('Revision decided')} />}
            {dialog?.type === 'preview' && <QuotationPreviewDialog estimateId={estimateId} onClose={() => setDialog(null)} />}
            {dialog?.type === 'action' && <ActionDialog title={ACTION_LABELS[dialog.a]} needsNote confirmText={ACTION_LABELS[dialog.a]} onClose={() => setDialog(null)} onConfirm={async (note) => { await estimateApi.action(estimateId, dialog.a, note); refresh(`${ACTION_LABELS[dialog.a]} done`); }} />}
            {dialog?.type === 'convert' && e && <ConvertDialog estimate={e} onClose={() => setDialog(null)} onDone={(r) => navigate(rolePath(`/projects/${r.project?.id ?? r.project_id}`))} />}
            {dialog?.type === 'template' && <TemplateNameDialog id={estimateId} onClose={() => setDialog(null)} onSaved={() => refresh('Saved to the Setup Library')} />}
            {dialog?.type === 'del' && (
                <ConfirmDialog id="boq-del" title={`Delete ${dialog.kind}`} confirmText="Delete" busy={act.busy} error={act.error} onCancel={() => setDialog(null)} onConfirm={() => call(() => ({ group: estimateApi.removeGroup, scope: estimateApi.removeScope, item: estimateApi.removeItem })[dialog.kind](estimateId, dialog.row.id), 'Deleted')}>
                    <p>Delete <strong>{dialog.row.name ?? dialog.row.title ?? dialog.row.description}</strong>{dialog.kind !== 'item' ? ' and everything inside it' : ''}? This cannot be undone.</p>
                </ConfirmDialog>
            )}
        </div>
    );
};

const TemplateNameDialog = ({ id, onClose, onSaved }) => {
    const [name, setName] = useState('');
    const { busy, error, run } = useSubmit(() => {});
    return (
        <ConfirmDialog id="save-template" title="Save as template" confirmText={busy ? 'Saving…' : 'Save template'} busy={busy || !name.trim()} error={error} onCancel={onClose} onConfirm={() => run(async () => { await estimateApi.saveAsTemplate(id, { name }); onSaved(); })}>
            <Input label="Template name" value={name} onChange={(e) => setName(e.target.value)} maxLength={150} />
            <p className="mt-2 text-[13px] text-(--cms-muted)">A snapshot of the current BOQ structure and rates is saved to the Setup Library. Later edits to the estimate do not change it.</p>
        </ConfirmDialog>
    );
};

export default BoqEditorCom;
