import { useState } from 'react';
import Button from '../Button';
import { formatDate, formatDateTime } from '../projects/projectFormat';
import { Badge, Dialog, ErrorNotice, FormError, StatCard } from '../projects/projectUi';
import { useResource, useSubmit } from '../projects/projectHooks';
import { inventoryApi } from './inventoryApi';
import { money, qtyText, statusLabel } from './inventoryFormat';
import { DataTable, Input, Pager, Select, Skeleton, StatusBadge, TextArea, Toolbar } from './inventoryUi';
import InventoryExport from './InventoryExport';
import { tr, useLanguage } from '../../../i18n';

const NEEDS_REASON = { reject: 'Reason for rejecting', decline: 'Reason for declining', withdraw: 'Reason for withdrawing (optional)' };
const ACTION_LABEL = { get approve() { return tr('common:shared.approve'); }, get reject() { return tr('common:shared.reject'); }, get withdraw() { return tr('inventory:InventoryTransfers.withdraw'); }, get dispatch() { return tr('inventory:InventoryTransfers.dispatch'); }, get receive() { return tr('inventory:InventoryTransfers.receive'); }, get decline() { return tr('inventory:InventoryTransfers.decline'); }, get return() { return tr('inventory:InventoryTransfers.returnToSource'); } };
const ACTION_HELP = {
    dispatch: 'The stock leaves the source now and stays in transit until it is received.',
    receive: 'The stock is added to the destination at the cost it carried from the source.',
    decline: 'The stock stays in transit until an authorised user returns it to the source.',
    return: 'The declined stock goes back to the source location.',
};

const TransferActionDialog = ({ transfer, action, onClose, onDone }) => {
    useLanguage();
    const [notes, setNotes] = useState('');
    const { busy, error, run } = useSubmit(onDone);
    const required = action === 'reject' || action === 'decline';
    return (
        <Dialog id="transfer-action-title" title={`${ACTION_LABEL[action]} · ${transfer.transfer_no ?? transfer.request_no}`} onClose={onClose} footer={<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} /><Button text={busy ? tr('common:shared.working') : ACTION_LABEL[action]} variant={['reject', 'decline'].includes(action) ? 'danger' : 'primary'} disabled={busy || (required && !notes.trim())} onClick={() => run(() => inventoryApi.transferAction(transfer.id, action, { notes }))} /></>}>
            {ACTION_HELP[action] && <p>{ACTION_HELP[action]}</p>}
            {(NEEDS_REASON[action] || action === 'receive') && <TextArea label={NEEDS_REASON[action] ?? tr('common:shared.notesOptional')} value={notes} onChange={setNotes} />}
            <FormError message={error} />
        </Dialog>
    );
};

const TransferDialog = ({ id, canSeeCost, onClose, onChanged }) => {
    useLanguage();
    const r = useResource((s) => inventoryApi.transfer(id, s), [id]);
    const [action, setAction] = useState(null);
    const t = r.data?.transfer;
    return (
        <>
        <Dialog id="transfer-title" title={t ? t.transfer_no : tr('inventory:InventoryTransfers.transfer')} onClose={onClose} wide footer={t?.actions?.length ? t.actions.map((a) => <Button key={a} text={ACTION_LABEL[a]} variant={['reject', 'decline', 'withdraw'].includes(a) ? 'secondary' : 'primary'} onClick={() => setAction(a)} />) : undefined}>
            {r.error ? <ErrorNotice message={r.error} onRetry={r.reload} /> : !t ? <Skeleton /> : (
                <>
                    <p className="flex flex-wrap items-center gap-2"><StatusBadge status={t.status} />{t.overdue && <Badge tone="danger">{tr('inventory:InventoryTransfers.overdueDays', { days_in_transit: t.days_in_transit })}</Badge>}<span>{t.from_name} → {t.to_name}</span></p>
                    <p className="text-xs text-(--cms-muted)">{tr('inventory:InventoryTransfers.requestedBy')} {t.requested_by_name} · {formatDate(t.transfer_date)}{t.approved_by_name && ` · ${tr('inventory:msg.approvedBy', { name: t.approved_by_name })}`}{t.dispatched_by_name && ` · ${tr('inventory:msg.sentBy', { name: t.dispatched_by_name })}`}{t.received_by_name && ` · ${tr('inventory:msg.receivedBy', { name: t.received_by_name })}`}{t.decline_reason && ` · ${tr('inventory:msg.declinedReason', { reason: t.decline_reason })}`}</p>
                    <DataTable rows={r.data.items} empty={{ title: tr('common:shared.noLines') }} cols={[
                        { h: tr('common:more.td8169782'), f: (i) => `${i.code} · ${i.material}` },
                        { h: tr('common:more.t44f6af69'), right: true, f: (i) => `${qtyText(i.qty)} ${i.unit}` },
                        ...(canSeeCost ? [{ h: tr('common:more.tcc680710'), right: true, f: (i) => (i.value === null || i.value === undefined ? tr('common:more.te9902072') : money(i.value)) }] : []),
                    ]} />
                    <p className="text-xs text-(--cms-muted)">{tr('inventory:InventoryTransfers.aTransferRelocatesStockOnly')}</p>
                    {r.data.events?.length > 0 && <ul className="text-[13px]">{r.data.events.map((e, n) => <li key={n}>{formatDateTime(e.created_at)} · {statusLabel(e.to_status)} · {e.actor}{e.notes && ` · ${e.notes}`}</li>)}</ul>}
                </>
            )}
        </Dialog>
        {action && t && <TransferActionDialog transfer={t} action={action} onClose={() => setAction(null)} onDone={() => { setAction(null); r.reload(); onChanged(); }} />}
        </>
    );
};

const InventoryTransfers = ({ notify, canSeeCost, refreshKey, onChanged }) => {
    useLanguage();
    const [f, setF] = useState({ search: '', status: '', direction: '', overdue: '', from: '', to: '' });
    const [page, setPage] = useState(1);
    const [open, setOpen] = useState(null);
    const list = useResource((s) => inventoryApi.transfers({ ...f, page, limit: 25 }, s), [f.search, f.status, f.direction, f.overdue, f.from, f.to, page, refreshKey]);
    const setFilter = (patch) => { setF((c) => ({ ...c, ...patch })); setPage(1); };
    const sum = list.data?.summary;
    const directions = list.data?.directions ?? {};
    return (
        <div className="flex min-w-0 flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label={tr('inventory:InventoryTransfers.awaitingApproval')} value={sum?.awaiting ?? '—'} />
                <StatCard label={tr('inventory:InventoryTransfers.inTransit')} value={sum?.in_transit ?? '—'} />
                <StatCard label={tr('common:shared.overdue')} value={sum?.overdue ?? '—'} tone={sum?.overdue ? 'text-(--cms-danger)' : ''} note={list.data ? tr('inventory:InventoryTransfers.moreThanDaysInTransit', { overdue_days: list.data.overdue_days }) : undefined} />
                <StatCard label={tr('inventory:InventoryTransfers.declinedToReturn')} value={sum?.declined ?? '—'} />
            </div>
            <Toolbar>
                <Input label={tr('common:shared.search')} value={f.search} onChange={(x) => setFilter({ search: x })} placeholder={tr('inventory:InventoryTransfers.transferNumberOrReference')} className="min-w-40 flex-1" />
                <Select label={tr('common:shared.status')} value={f.status} onChange={(x) => setFilter({ status: x })} options={['awaiting_approval', 'approved', 'in_transit', 'received', 'rejected', 'withdrawn', 'declined', 'returned'].map((s) => ({ value: s, label: statusLabel(s) }))} placeholder={tr('common:shared.all')} className="min-w-36" />
                <Select label={tr('inventory:InventoryTransfers.direction')} value={f.direction} onChange={(x) => setFilter({ direction: x })} options={Object.entries(directions).map(([value, label]) => ({ value, label }))} placeholder={tr('common:shared.all')} className="min-w-40" />
                <Select label={tr('common:shared.overdue')} value={f.overdue} onChange={(x) => setFilter({ overdue: x })} options={[{ value: 'true', label: tr('inventory:InventoryTransfers.overdueOnly') }]} placeholder={tr('common:shared.all')} className="min-w-32" />
                <Input label={tr('common:shared.from')} type="date" value={f.from} onChange={(x) => setFilter({ from: x })} />
                <Input label={tr('common:shared.to')} type="date" value={f.to} onChange={(x) => setFilter({ to: x })} />
                <InventoryExport report="transfers" params={f} notify={notify} />
            </Toolbar>
            {list.error ? <ErrorNotice message={list.error} onRetry={list.reload} /> : list.loading ? <Skeleton /> : (
                <>
                    <DataTable rows={list.data.rows} onRow={(r) => setOpen(r.id)} empty={{ title: tr('inventory:InventoryTransfers.noTransfers'), text: tr('inventory:InventoryTransfers.transfersBetweenWarehousesAndSite') }} cols={[
                        { h: tr('common:more.tcbb4cc49'), f: (r) => <span className="font-semibold text-(--cms-ink)">{r.transfer_no}</span> },
                        { h: tr('common:more.teb9a4bc1'), f: (r) => formatDate(r.transfer_date) },
                        { h: tr('common:more.t0fa1a303'), f: (r) => `${r.from_name} → ${r.to_name}` },
                        { h: tr('common:more.t2402ea36'), f: (r) => r.materials_text ?? '—' },
                        { h: tr('common:more.t5108c2f7'), f: (r) => r.requested_by_name },
                        { h: tr('common:more.t63b0b575'), f: (r) => (r.days_in_transit === null || r.days_in_transit === undefined ? '—' : <>{r.days_in_transit} d{r.overdue && <> <Badge tone="danger">{tr('common:shared.overdue')}</Badge></>}</>) },
                        ...(canSeeCost ? [{ h: tr('common:more.t8dce170d'), right: true, f: (r) => money(r.total_value) }] : []),
                        { h: tr('common:more.tbae7d5be'), f: (r) => <StatusBadge status={r.status} /> },
                    ]} />
                    <Pager total={list.data.total} page={page} limit={25} onPage={setPage} />
                </>
            )}
            {open && <TransferDialog id={open} canSeeCost={canSeeCost} onClose={() => setOpen(null)} onChanged={() => { list.reload(); onChanged(); }} />}
        </div>
    );
};

export default InventoryTransfers;
