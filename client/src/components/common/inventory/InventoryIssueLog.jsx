import { useState } from 'react';
import Button from '../Button';
import { newRequestKey, useDebounced } from '../leads/leadHooks';
import { formatDate, formatDateTime } from '../projects/projectFormat';
import { Badge, Dialog, ErrorNotice, FormError, StatCard } from '../projects/projectUi';
import { useResource, useSubmit } from '../projects/projectHooks';
import { inventoryApi } from './inventoryApi';
import { money, opts, qtyText, statusLabel } from './inventoryFormat';
import { DataTable, Input, Pager, Select, Skeleton, StatusBadge, TextArea, Toolbar } from './inventoryUi';
import InventoryExport from './InventoryExport';

const ReturnDialog = ({ detail, canSeeCost, onClose, onDone }) => {
    const [qty, setQty] = useState({});
    const [reason, setReason] = useState('');
    const [key] = useState(newRequestKey);
    const { busy, error, run } = useSubmit(onDone);
    const items = detail.items.map((i) => ({ ...i, left: Number((i.qty - i.returned_qty).toFixed(3)) })).filter((i) => i.left > 0);
    const lines = items.filter((i) => Number(qty[i.id]) > 0).map((i) => ({ issue_item_id: i.id, qty: Number(qty[i.id]) }));
    return (
        <Dialog id="return-title" title={`Return to store · ${detail.issue.issue_no}`} onClose={onClose} wide footer={<><Button text="Cancel" variant="secondary" onClick={onClose} /><Button text={busy ? 'Saving…' : 'Return to store'} onClick={() => run(() => inventoryApi.returnIssue(detail.issue.id, { reason, items: lines }, key))} disabled={busy || !lines.length || !reason.trim()} /></>}>
            <p className="text-[13px] text-(--cms-muted)">Returned material goes back to {detail.issue.location} {canSeeCost ? 'at its original issue cost' : ''}, and the project consumption is reduced accordingly.</p>
            {items.map((i) => (
                <Input key={i.id} label={`${i.code} · ${i.material} — returnable ${qtyText(i.left)} ${i.unit}`} type="number" min="0" max={i.left} step="any" inputMode="decimal" value={qty[i.id] ?? ''} onChange={(x) => setQty((c) => ({ ...c, [i.id]: x }))} />
            ))}
            <TextArea label="Reason" value={reason} onChange={setReason} />
            <FormError message={error} />
        </Dialog>
    );
};

const IssueDialog = ({ id, canReturn, canSeeCost, onClose, onChanged }) => {
    const r = useResource((s) => inventoryApi.issue(id, s), [id]);
    const [ret, setRet] = useState(false);
    const d = r.data;
    const open = d && ['posted', 'returned'].includes(d.issue.status) && d.items.some((i) => i.qty - i.returned_qty > 0);
    return (
        <>
        <Dialog id="issue-title" title={d ? d.issue.issue_no : 'Issue'} onClose={onClose} wide footer={open && canReturn ? <Button text="Return to store" variant="secondary" onClick={() => setRet(true)} /> : undefined}>
            {r.error ? <ErrorNotice message={r.error} onRetry={r.reload} /> : !d ? <Skeleton /> : (
                <>
                    <p className="flex flex-wrap items-center gap-2"><StatusBadge status={d.issue.status} />{d.issue.self_approved && <Badge tone="info">Self-approved</Badge>}<span>{formatDate(d.issue.issue_date)} · {d.issue.project_name}{d.issue.phase_name && ` · ${d.issue.phase_name}`} · from {d.issue.location}</span></p>
                    <p className="text-xs text-(--cms-muted)">Requested by {d.issue.requested_by_name}{d.issue.decided_by_name && ` · decided by ${d.issue.decided_by_name}`}{d.issue.decision_notes && ` · “${d.issue.decision_notes}”`}</p>
                    <DataTable rows={d.items} empty={{ title: 'No lines' }} cols={[
                        { h: 'Material', f: (i) => `${i.code} · ${i.material}` },
                        { h: 'Issued', right: true, f: (i) => `${qtyText(i.qty)} ${i.unit}` },
                        { h: 'Returned', right: true, f: (i) => qtyText(i.returned_qty) },
                        { h: 'Net', right: true, f: (i) => qtyText(i.qty - i.returned_qty) },
                        ...(canSeeCost ? [{ h: 'Cost', right: true, f: (i) => money(i.value) }, { h: 'Net cost', right: true, f: (i) => money(i.net_value ?? i.value - (i.returned_value ?? 0)) }] : []),
                    ]} />
                    {canSeeCost && d.issue.status !== 'pending_approval' && <p className="text-[13px] font-semibold text-(--cms-ink)">Net material cost: {money(d.issue.net_value)} <span className="font-normal text-(--cms-muted)">— a stock consumption cost, not a cash payment.</span></p>}
                    {d.returns?.length > 0 && <div><h3 className="mb-1 text-[13px] font-semibold text-(--cms-ink)">Returns</h3><ul className="text-[13px]">{d.returns.map((x) => <li key={x.id}>{x.return_no} · {formatDate(x.return_date)} · {x.reason} · {x.returned_by}{canSeeCost && ` · ${money(x.total_value)}`}</li>)}</ul></div>}
                    {d.events?.length > 0 && <div><h3 className="mb-1 text-[13px] font-semibold text-(--cms-ink)">History</h3><ul className="text-[13px]">{d.events.map((e, n) => <li key={n}>{formatDateTime(e.created_at)} · {statusLabel(e.to_status)} · {e.actor}{e.notes && ` · ${e.notes}`}</li>)}</ul></div>}
                </>
            )}
        </Dialog>
        {ret && d && <ReturnDialog detail={d} canSeeCost={canSeeCost} onClose={() => setRet(false)} onDone={() => { setRet(false); r.reload(); onChanged(); }} />}
        </>
    );
};

const InventoryIssueLog = ({ notify, canReturn, canSeeCost, refreshKey, onChanged }) => {
    const [f, setF] = useState({ search: '', project_id: '', status: '', material_id: '', from: '', to: '', approval_type: '' });
    const [page, setPage] = useState(1);
    const [open, setOpen] = useState(null);
    const search = useDebounced(f.search);
    const params = { ...f, search };
    const list = useResource((s) => inventoryApi.issues({ ...params, page, limit: 25 }, s), [search, f.project_id, f.status, f.material_id, f.from, f.to, f.approval_type, page, refreshKey]);
    const projects = useResource((s) => inventoryApi.projects(s), []);
    const materials = useResource((s) => inventoryApi.materials({ limit: 100 }, s), []);
    const setFilter = (patch) => { setF((c) => ({ ...c, ...patch })); setPage(1); };
    const sum = list.data?.summary;
    return (
        <div className="flex min-w-0 flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Issues" value={sum?.issues ?? '—'} note={sum ? `${sum.pending} pending` : undefined} />
                {canSeeCost && <StatCard label="Issued cost" value={sum ? money(sum.posted_value) : '—'} note="Stock consumption, not cash" />}
                {canSeeCost && <StatCard label="Returned cost" value={sum ? money(sum.returned_value) : '—'} />}
                <StatCard label="Self-approved" value={sum?.self_approved ?? '—'} note={sum ? `${sum.rejected} rejected` : undefined} />
            </div>
            <Toolbar>
                <Input label="Search" value={f.search} onChange={(x) => setFilter({ search: x })} placeholder="Issue number or material" className="min-w-40 flex-1" />
                <Select label="Project" value={f.project_id} onChange={(x) => setFilter({ project_id: x })} options={opts(projects.data?.projects)} placeholder="All projects" className="min-w-40" />
                <Select label="Material" value={f.material_id} onChange={(x) => setFilter({ material_id: x })} options={opts(materials.data?.materials, (m) => `${m.code} · ${m.name}`)} placeholder="All materials" className="min-w-40" />
                <Select label="Status" value={f.status} onChange={(x) => setFilter({ status: x })} options={['pending_approval', 'posted', 'rejected', 'withdrawn', 'returned'].map((s) => ({ value: s, label: statusLabel(s) }))} placeholder="All" className="min-w-36" />
                <Select label="Approval" value={f.approval_type} onChange={(x) => setFilter({ approval_type: x })} options={[{ value: 'self_approved', label: 'Self-approved' }, { value: 'approved', label: 'Approved by another user' }]} placeholder="All" className="min-w-36" />
                <Input label="From" type="date" value={f.from} onChange={(x) => setFilter({ from: x })} />
                <Input label="To" type="date" value={f.to} onChange={(x) => setFilter({ to: x })} />
                <InventoryExport report="issues" params={params} notify={notify} />
            </Toolbar>
            {list.error ? <ErrorNotice message={list.error} onRetry={list.reload} /> : list.loading ? <Skeleton /> : (
                <>
                    <DataTable rows={list.data.rows} rowKey={(r) => r.item_id} onRow={(r) => setOpen(r.issue_id)} empty={{ title: 'No material issues', text: 'Issued material appears here once stock is issued to a project.' }} cols={[
                        { h: 'Issue', f: (r) => <span className="font-semibold text-(--cms-ink)">{r.issue_no}</span> },
                        { h: 'Date', f: (r) => formatDate(r.issue_date) },
                        { h: 'Material', f: (r) => `${r.code} · ${r.material}` },
                        { h: 'Quantity', right: true, f: (r) => `${qtyText(r.qty)} ${r.unit}${r.returned_qty ? ` (−${qtyText(r.returned_qty)})` : ''}` },
                        { h: 'Project', f: (r) => r.project_name },
                        { h: 'From', f: (r) => r.from_location },
                        ...(canSeeCost ? [{ h: 'Cost', right: true, f: (r) => money(r.value - (r.returned_value ?? 0)) }] : []),
                        { h: 'By', f: (r) => <>{r.issued_by}{r.self_approved && <> <Badge tone="info">Self</Badge></>}</> },
                        { h: 'Status', f: (r) => <StatusBadge status={r.status} /> },
                    ]} />
                    <Pager total={list.data.total} page={page} limit={25} onPage={setPage} />
                </>
            )}
            {open && <IssueDialog id={open} canReturn={canReturn} canSeeCost={canSeeCost} onClose={() => setOpen(null)} onChanged={() => { list.reload(); onChanged(); }} />}
        </div>
    );
};

export default InventoryIssueLog;
