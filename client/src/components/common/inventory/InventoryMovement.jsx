import { useState } from 'react';
import Button from '../Button';
import { newRequestKey } from '../leads/leadHooks';
import { ErrorNotice, FormError } from '../projects/projectUi';
import { useResource, useSubmit } from '../projects/projectHooks';
import { inventoryApi } from './inventoryApi';
import { opts, qtyText, today } from './inventoryFormat';
import { Input, Select, Skeleton, TextArea } from './inventoryUi';

const blank = () => ({ material_id: '', qty: '' });

// Issue (consumption, creates project cost) and Transfer (relocation only) are separate actions.
const InventoryMovement = ({ notify, onChanged, isAdmin }) => {
    const [mode, setMode] = useState('issue');
    const [v, setV] = useState({ location_id: '', project_id: '', phase_id: '', boq_scope_id: '', to_kind: 'project', to_location_id: '', to_project_id: '', issue_date: today(), reference: '', notes: '' });
    const [lines, setLines] = useState([blank()]);
    const [key, setKey] = useState(newRequestKey);
    const set = (patch) => setV((c) => ({ ...c, ...patch }));
    const locations = useResource((s) => inventoryApi.locations({ status: 'active' }, s), []);
    const projects = useResource((s) => inventoryApi.projects(s), []);
    const materials = useResource((s) => inventoryApi.materials({ status: 'active', limit: 100 }, s), []);
    const stock = useResource((s) => (v.location_id ? inventoryApi.stock({ location_id: v.location_id, limit: 100 }, s) : Promise.resolve({ rows: [] })), [v.location_id]);
    const { busy, error, run, setError } = useSubmit(() => {});

    const locs = locations.data?.locations ?? [];
    const available = (id) => stock.data?.rows?.find((r) => String(r.material_id) === String(id));
    const project = (projects.data?.projects ?? []).find((p) => String(p.id) === String(v.project_id));
    const sourceLoc = locs.find((l) => String(l.id) === String(v.location_id));
    // Issuing from a site store always charges that store's project.
    const issueProject = sourceLoc?.kind === 'site_store' ? String(sourceLoc.project_id) : v.project_id;
    const setLine = (i, patch) => setLines((c) => c.map((l, n) => (n === i ? { ...l, ...patch } : l)));
    const items = lines.filter((l) => l.material_id && Number(l.qty) > 0).map((l) => ({ material_id: l.material_id, qty: Number(l.qty) }));

    const submit = () => run(async () => {
        if (mode === 'issue') {
            const r = await inventoryApi.createIssue({ location_id: v.location_id, project_id: issueProject, phase_id: v.phase_id || undefined, boq_scope_id: v.boq_scope_id || undefined, issue_date: v.issue_date, notes: v.notes, items }, key);
            notify(r.issue.status === 'posted' ? `Issue ${r.issue.issue_no} posted` : `Issue ${r.issue.issue_no} sent for approval`);
        } else {
            const r = await inventoryApi.createTransfer({
                from_location_id: v.location_id, transfer_date: v.issue_date, reference: v.reference, notes: v.notes, items,
                ...(v.to_kind === 'project' ? { to_project_id: v.to_project_id } : { to_location_id: v.to_location_id }),
            }, key);
            notify(r.transfer.status === 'awaiting_approval' ? `Transfer ${r.transfer.transfer_no} sent for approval` : `Transfer ${r.transfer.transfer_no} approved`);
        }
        setLines([blank()]); setKey(newRequestKey()); setV((c) => ({ ...c, notes: '', reference: '' })); stock.reload(); onChanged();
    });
    const ready = v.location_id && items.length > 0 && (mode === 'issue' ? issueProject : (v.to_kind === 'project' ? v.to_project_id : v.to_location_id));

    return (
        <section className="cms-panel flex min-w-0 flex-col gap-3 p-4" aria-label="Movement form">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-2" role="group" aria-label="Movement type">
                    <button type="button" className="cms-tab shrink-0 border-b-2 border-transparent" aria-pressed={mode === 'issue'} onClick={() => { setMode('issue'); setError(''); }}>Issue to project (consumption)</button>
                    <button type="button" className="cms-tab shrink-0 border-b-2 border-transparent" aria-pressed={mode === 'transfer'} onClick={() => { setMode('transfer'); setError(''); }}>Transfer (relocation)</button>
                </div>
            </div>
            <p className="text-[13px] text-(--cms-muted)">
                {mode === 'issue' ? 'An issue consumes stock and records a material cost against the project. It is not a cash payment.' : 'A transfer only moves stock between locations. It creates no project cost and no cash entry.'}
                {' '}{isAdmin ? 'Your requests are applied immediately.' : 'Your request goes to the administrator for approval; the stock is reserved meanwhile.'}
            </p>
            {(locations.error || projects.error || materials.error) && <ErrorNotice message={locations.error || projects.error || materials.error} onRetry={() => { locations.reload(); projects.reload(); materials.reload(); }} />}
            {locations.loading ? <Skeleton /> : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <Select label={mode === 'issue' ? 'Issue from' : 'Transfer from'} value={v.location_id} onChange={(x) => { set({ location_id: x }); setLines([blank()]); }} options={opts(locs)} placeholder="Select location" />
                    {mode === 'issue' ? (
                        <>
                            {sourceLoc?.kind === 'site_store' ? <Input label="Project" value={sourceLoc.project_name} disabled onChange={() => {}} /> : <Select label="Project" value={v.project_id} onChange={(x) => set({ project_id: x, phase_id: '', boq_scope_id: '' })} options={opts(projects.data?.projects)} placeholder="Select project" />}
                            <Select label="Phase (optional)" value={v.phase_id} onChange={(x) => set({ phase_id: x })} options={opts((projects.data?.projects ?? []).find((p) => String(p.id) === issueProject)?.phases)} placeholder="No phase" />
                            <Select label="BOQ scope (optional)" value={v.boq_scope_id} onChange={(x) => set({ boq_scope_id: x })} options={opts((projects.data?.projects ?? []).find((p) => String(p.id) === issueProject)?.scopes, 'title')} placeholder="No scope" />
                        </>
                    ) : (
                        <>
                            <Select label="Destination type" value={v.to_kind} onChange={(x) => set({ to_kind: x })} options={[{ value: 'project', label: 'Project site store' }, { value: 'location', label: 'Warehouse or existing store' }]} placeholder="Type" />
                            {v.to_kind === 'project'
                                ? <Select label="Destination project" value={v.to_project_id} onChange={(x) => set({ to_project_id: x })} options={opts(projects.data?.projects)} placeholder="Select project" />
                                : <Select label="Destination" value={v.to_location_id} onChange={(x) => set({ to_location_id: x })} options={opts(locs.filter((l) => String(l.id) !== String(v.location_id)))} placeholder="Select destination" />}
                            <Input label="Reference (optional)" value={v.reference} onChange={(x) => set({ reference: x })} />
                        </>
                    )}
                    <Input label="Date" type="date" value={v.issue_date} max={today()} onChange={(x) => set({ issue_date: x })} />
                </div>
            )}
            {project && mode === 'issue' && !project.phases?.length && <p className="text-xs text-(--cms-muted)">This project has no phases, so consumption is recorded against the project only.</p>}
            <div className="flex flex-col gap-3">
                {lines.map((l, i) => {
                    const a = available(l.material_id);
                    return (
                        <div key={i} className="grid gap-3 rounded-lg border border-(--cms-line) p-3 sm:grid-cols-2 lg:grid-cols-4">
                            <Select label="Material" value={l.material_id} onChange={(x) => setLine(i, { material_id: x })} options={opts(materials.data?.materials, (m) => `${m.code} · ${m.name}`)} className="lg:col-span-2" />
                            <Input label={`Quantity${a ? ` (${a.unit})` : ''}`} type="number" min="0" step="any" inputMode="decimal" value={l.qty} onChange={(x) => setLine(i, { qty: x })} />
                            <div className="flex items-end justify-between gap-2 text-xs text-(--cms-muted)">
                                <span>{v.location_id && l.material_id ? `Available: ${qtyText(a?.available ?? 0)}` : ''}</span>
                                {lines.length > 1 && <Button text="Remove" variant="secondary" onClick={() => setLines((c) => c.filter((_, n) => n !== i))} />}
                            </div>
                        </div>
                    );
                })}
                <div><Button text="Add material" variant="secondary" onClick={() => setLines((c) => [...c, blank()])} /></div>
            </div>
            <TextArea label="Notes" value={v.notes} onChange={(x) => set({ notes: x })} />
            <FormError message={error} />
            <div><Button text={busy ? 'Submitting…' : mode === 'issue' ? 'Issue material' : 'Create transfer'} onClick={submit} disabled={busy || !ready} /></div>
        </section>
    );
};

export default InventoryMovement;
