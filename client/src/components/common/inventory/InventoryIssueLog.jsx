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
import { tr, useLanguage } from '../../../i18n';

const ReturnDialog = ({ detail, canSeeCost, onClose, onDone }) => {
    useLanguage();
    const [qty, setQty] = useState({});
    const [reason, setReason] = useState('');
    const [key] = useState(newRequestKey);
    const { busy, error, run } = useSubmit(onDone);
    const items = detail.items.map((i) => ({ ...i, left: Number((i.qty - i.returned_qty).toFixed(3)) })).filter((i) => i.left > 0);
    const lines = items.filter((i) => Number(qty[i.id]) > 0).map((i) => ({ issue_item_id: i.id, qty: Number(qty[i.id]) }));
    return (
        <Dialog id="return-title" title={tr('inventory:InventoryIssueLog.returnToStore', { issue_no: detail.issue.issue_no })} onClose={onClose} wide footer={<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} /><Button text={busy ? tr('common:shared.saving') : tr('inventory:InventoryIssueLog.returnToStore2')} onClick={() => run(() => inventoryApi.returnIssue(detail.issue.id, { reason, items: lines }, key))} disabled={busy || !lines.length || !reason.trim()} /></>}>
            <p className="text-[13px] text-(--cms-muted)">{tr(canSeeCost ? 'inventory:msg.returnAtCost' : 'inventory:msg.returnNote', { location: detail.issue.location })}</p>
            {items.map((i) => (
                <Input key={i.id} label={tr('inventory:InventoryIssueLog.returnable', { code: i.code, material: i.material, left: qtyText(i.left), unit: i.unit })} type="number" min="0" max={i.left} step="any" inputMode="decimal" value={qty[i.id] ?? ''} onChange={(x) => setQty((c) => ({ ...c, [i.id]: x }))} />
            ))}
            <TextArea label={tr('common:shared.reason')} value={reason} onChange={setReason} />
            <FormError message={error} />
        </Dialog>
    );
};

const IssueDialog = ({ id, canReturn, canSeeCost, onClose, onChanged }) => {
    useLanguage();
    const r = useResource((s) => inventoryApi.issue(id, s), [id]);
    const [ret, setRet] = useState(false);
    const d = r.data;
    const open = d && ['posted', 'returned'].includes(d.issue.status) && d.items.some((i) => i.qty - i.returned_qty > 0);
    return (
        <>
        <Dialog id="issue-title" title={d ? d.issue.issue_no : tr('inventory:InventoryIssueLog.issue')} onClose={onClose} wide footer={open && canReturn ? <Button text={tr('inventory:InventoryIssueLog.returnToStore2')} variant="secondary" onClick={() => setRet(true)} /> : undefined}>
            {r.error ? <ErrorNotice message={r.error} onRetry={r.reload} /> : !d ? <Skeleton /> : (
                <>
                    <p className="flex flex-wrap items-center gap-2"><StatusBadge status={d.issue.status} />{d.issue.self_approved && <Badge tone="info">{tr('inventory:InventoryIssueLog.selfApproved')}</Badge>}<span>{formatDate(d.issue.issue_date)} · {d.issue.project_name}{d.issue.phase_name && ` · ${d.issue.phase_name}`} {tr('inventory:msg.fromLocation', { location: d.issue.location })}</span></p>
                    <p className="text-xs text-(--cms-muted)">{tr('inventory:InventoryIssueLog.requestedBy')} {d.issue.requested_by_name}{d.issue.decided_by_name && ` · ${tr('inventory:msg.decidedBy', { name: d.issue.decided_by_name })}`}{d.issue.decision_notes && ` · “${d.issue.decision_notes}”`}</p>
                    <DataTable rows={d.items} empty={{ title: tr('common:shared.noLines') }} cols={[
                        { h: tr('common:more.td8169782'), f: (i) => `${i.code} · ${i.material}` },
                        { h: tr('common:more.tdeb5d5e2'), right: true, f: (i) => `${qtyText(i.qty)} ${i.unit}` },
                        { h: tr('common:more.t870770a9'), right: true, f: (i) => qtyText(i.returned_qty) },
                        { h: tr('common:more.t9bb81c2e'), right: true, f: (i) => qtyText(i.qty - i.returned_qty) },
                        ...(canSeeCost ? [{ h: tr('common:more.t64ae43e8'), right: true, f: (i) => money(i.value) }, { h: tr('common:more.t8f7b99f4'), right: true, f: (i) => money(i.net_value ?? i.value - (i.returned_value ?? 0)) }] : []),
                    ]} />
                    {canSeeCost && d.issue.status !== 'pending_approval' && <p className="text-[13px] font-semibold text-(--cms-ink)">{tr('inventory:InventoryIssueLog.netMaterialCost', { net_value: money(d.issue.net_value) })} <span className="font-normal text-(--cms-muted)">{tr('inventory:InventoryIssueLog.aStockConsumptionCostNot')}</span></p>}
                    {d.returns?.length > 0 && <div><h3 className="mb-1 text-[13px] font-semibold text-(--cms-ink)">{tr('inventory:InventoryIssueLog.returns')}</h3><ul className="text-[13px]">{d.returns.map((x) => <li key={x.id}>{x.return_no} · {formatDate(x.return_date)} · {x.reason} · {x.returned_by}{canSeeCost && ` · ${money(x.total_value)}`}</li>)}</ul></div>}
                    {d.events?.length > 0 && <div><h3 className="mb-1 text-[13px] font-semibold text-(--cms-ink)">{tr('inventory:InventoryIssueLog.history')}</h3><ul className="text-[13px]">{d.events.map((e, n) => <li key={n}>{formatDateTime(e.created_at)} · {statusLabel(e.to_status)} · {e.actor}{e.notes && ` · ${e.notes}`}</li>)}</ul></div>}
                </>
            )}
        </Dialog>
        {ret && d && <ReturnDialog detail={d} canSeeCost={canSeeCost} onClose={() => setRet(false)} onDone={() => { setRet(false); r.reload(); onChanged(); }} />}
        </>
    );
};

const InventoryIssueLog = ({ notify, canReturn, canSeeCost, refreshKey, onChanged }) => {
    useLanguage();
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
                <StatCard label={tr('inventory:InventoryIssueLog.issues')} value={sum?.issues ?? '—'} note={sum ? tr('common:more.t69e8928c', { pending: sum.pending }) : undefined} />
                {canSeeCost && <StatCard label={tr('inventory:InventoryIssueLog.issuedCost')} value={sum ? money(sum.posted_value) : '—'} note={tr('inventory:InventoryIssueLog.stockConsumptionNotCash')} />}
                {canSeeCost && <StatCard label={tr('inventory:InventoryIssueLog.returnedCost')} value={sum ? money(sum.returned_value) : '—'} />}
                <StatCard label={tr('inventory:InventoryIssueLog.selfApproved')} value={sum?.self_approved ?? '—'} note={sum ? tr('common:more.t263d2947', { rejected: sum.rejected }) : undefined} />
            </div>
            <Toolbar>
                <Input label={tr('common:shared.search')} value={f.search} onChange={(x) => setFilter({ search: x })} placeholder={tr('inventory:InventoryIssueLog.issueNumberOrMaterial')} className="min-w-40 flex-1" />
                <Select label={tr('common:shared.project')} value={f.project_id} onChange={(x) => setFilter({ project_id: x })} options={opts(projects.data?.projects)} placeholder={tr('common:shared.allProjects')} className="min-w-40" />
                <Select label={tr('common:shared.material')} value={f.material_id} onChange={(x) => setFilter({ material_id: x })} options={opts(materials.data?.materials, (m) => `${m.code} · ${m.name}`)} placeholder={tr('inventory:InventoryIssueLog.allMaterials')} className="min-w-40" />
                <Select label={tr('common:shared.status')} value={f.status} onChange={(x) => setFilter({ status: x })} options={['pending_approval', 'posted', 'rejected', 'withdrawn', 'returned'].map((s) => ({ value: s, label: statusLabel(s) }))} placeholder={tr('common:shared.all')} className="min-w-36" />
                <Select label={tr('inventory:InventoryIssueLog.approval')} value={f.approval_type} onChange={(x) => setFilter({ approval_type: x })} options={[{ value: 'self_approved', label: tr('inventory:InventoryIssueLog.selfApproved') }, { value: 'approved', label: tr('inventory:InventoryIssueLog.approvedByAnotherUser') }]} placeholder={tr('common:shared.all')} className="min-w-36" />
                <Input label={tr('common:shared.from')} type="date" value={f.from} onChange={(x) => setFilter({ from: x })} />
                <Input label={tr('common:shared.to')} type="date" value={f.to} onChange={(x) => setFilter({ to: x })} />
                <InventoryExport report="issues" params={params} notify={notify} />
            </Toolbar>
            {list.error ? <ErrorNotice message={list.error} onRetry={list.reload} /> : list.loading ? <Skeleton /> : (
                <>
                    <DataTable rows={list.data.rows} rowKey={(r) => r.item_id} onRow={(r) => setOpen(r.issue_id)} empty={{ title: tr('inventory:InventoryIssueLog.noMaterialIssues'), text: tr('inventory:InventoryIssueLog.issuedMaterialAppearsHereOnce') }} cols={[
                        { h: tr('common:more.t73781a12'), f: (r) => <span className="font-semibold text-(--cms-ink)">{r.issue_no}</span> },
                        { h: tr('common:more.teb9a4bc1'), f: (r) => formatDate(r.issue_date) },
                        { h: tr('common:more.td8169782'), f: (r) => `${r.code} · ${r.material}` },
                        { h: tr('common:more.t44f6af69'), right: true, f: (r) => `${qtyText(r.qty)} ${r.unit}${r.returned_qty ? ` (−${qtyText(r.returned_qty)})` : ''}` },
                        { h: tr('common:more.tf6f4da8d'), f: (r) => r.project_name },
                        { h: tr('common:more.t3f66052a'), f: (r) => r.from_location },
                        ...(canSeeCost ? [{ h: tr('common:more.t64ae43e8'), right: true, f: (r) => money(r.value - (r.returned_value ?? 0)) }] : []),
                        { h: tr('common:more.tcfadbd7a'), f: (r) => <>{r.issued_by}{r.self_approved && <> <Badge tone="info">{tr('inventory:InventoryIssueLog.self')}</Badge></>}</> },
                        { h: tr('common:more.tbae7d5be'), f: (r) => <StatusBadge status={r.status} /> },
                    ]} />
                    <Pager total={list.data.total} page={page} limit={25} onPage={setPage} />
                </>
            )}
            {open && <IssueDialog id={open} canReturn={canReturn} canSeeCost={canSeeCost} onClose={() => setOpen(null)} onChanged={() => { list.reload(); onChanged(); }} />}
        </div>
    );
};

export default InventoryIssueLog;
