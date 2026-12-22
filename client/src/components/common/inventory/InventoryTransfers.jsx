import { useState } from 'react';
import Button from '../Button';
import { formatDate, formatDateTime } from '../projects/projectFormat';
import { Badge, Dialog, ErrorNotice, FormError, StatCard } from '../projects/projectUi';
import { useResource, useSubmit } from '../projects/projectHooks';
import { inventoryApi } from './inventoryApi';
import { money, qtyText, statusLabel } from './inventoryFormat';
import { DataTable, Input, Pager, Select, Skeleton, StatusBadge, TextArea, Toolbar } from './inventoryUi';
import InventoryExport from './InventoryExport';

const NEEDS_REASON = { reject: 'Reason for rejecting', decline: 'Reason for declining', withdraw: 'Reason for withdrawing (optional)' };
const ACTION_LABEL = { approve: 'Approve', reject: 'Reject', withdraw: 'Withdraw', dispatch: 'Dispatch', receive: 'Receive', decline: 'Decline', return: 'Return to source' };
const ACTION_HELP = {
    dispatch: 'The stock leaves the source now and stays in transit until it is received.',
    receive: 'The stock is added to the destination at the cost it carried from the source.',
    decline: 'The stock stays in transit until an authorised user returns it to the source.',
    return: 'The declined stock goes back to the source location.',
};

const TransferActionDialog = ({ transfer, action, onClose, onDone }) => {
    const [notes, setNotes] = useState('');
    const { busy, error, run } = useSubmit(onDone);
    const required = action === 'reject' || action === 'decline';
    return (
        <Dialog id="transfer-action-title" title={`${ACTION_LABEL[action]} · ${transfer.transfer_no ?? transfer.request_no}`} onClose={onClose} footer={<><Button text="Cancel" variant="secondary" onClick={onClose} /><Button text={busy ? 'Working…' : ACTION_LABEL[action]} variant={['reject', 'decline'].includes(action) ? 'danger' : 'primary'} disabled={busy || (required && !notes.trim())} onClick={() => run(() => inventoryApi.transferAction(transfer.id, action, { notes }))} /></>}>
            {ACTION_HELP[action] && <p>{ACTION_HELP[action]}</p>}
            {(NEEDS_REASON[action] || action === 'receive') && <TextArea label={NEEDS_REASON[action] ?? 'Notes (optional)'} value={notes} onChange={setNotes} />}
            <FormError message={error} />
        </Dialog>
    );
};

const TransferDialog = ({ id, canSeeCost, onClose, onChanged }) => {
    const r = useResource((s) => inventoryApi.transfer(id, s), [id]);
    const [action, setAction] = useState(null);
    const t = r.data?.transfer;
    return (
        <>
        <Dialog id="transfer-title" title={t ? t.transfer_no : 'Transfer'} onClose={onClose} wide footer={t?.actions?.length ? t.actions.map((a) => <Button key={a} text={ACTION_LABEL[a]} variant={['reject', 'decline', 'withdraw'].includes(a) ? 'secondary' : 'primary'} onClick={() => setAction(a)} />) : undefined}>
            {r.error ? <ErrorNotice message={r.error} onRetry={r.reload} /> : !t ? <Skeleton /> : (
                <>
                    <p className="flex flex-wrap items-center gap-2"><StatusBadge status={t.status} />{t.overdue && <Badge tone="danger">Overdue · {t.days_in_transit} days</Badge>}<span>{t.from_name} → {t.to_name}</span></p>
                    <p className="text-xs text-(--cms-muted)">Requested by {t.requested_by_name} · {formatDate(t.transfer_date)}{t.approved_by_name && ` · approved by ${t.approved_by_name}`}{t.dispatched_by_name && ` · sent by ${t.dispatched_by_name}`}{t.received_by_name && ` · received by ${t.received_by_name}`}{t.decline_reason && ` · declined: ${t.decline_reason}`}</p>
                    <DataTable rows={r.data.items} empty={{ title: 'No lines' }} cols={[
                        { h: 'Material', f: (i) => `${i.code} · ${i.material}` },
                        { h: 'Quantity', right: true, f: (i) => `${qtyText(i.qty)} ${i.unit}` },
                        ...(canSeeCost ? [{ h: 'Cost carried', right: true, f: (i) => (i.value === null || i.value === undefined ? 'Set at dispatch' : money(i.value)) }] : []),
                    ]} />
                    <p className="text-xs text-(--cms-muted)">A transfer relocates stock only. It creates no project cost and no cash entry.</p>
                    {r.data.events?.length > 0 && <ul className="text-[13px]">{r.data.events.map((e, n) => <li key={n}>{formatDateTime(e.created_at)} · {statusLabel(e.to_status)} · {e.actor}{e.notes && ` · ${e.notes}`}</li>)}</ul>}
                </>
            )}
        </Dialog>
        {action && t && <TransferActionDialog transfer={t} action={action} onClose={() => setAction(null)} onDone={() => { setAction(null); r.reload(); onChanged(); }} />}
        </>
    );
};

const InventoryTransfers = ({ notify, canSeeCost, refreshKey, onChanged }) => {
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
                <StatCard label="Awaiting approval" value={sum?.awaiting ?? '—'} />
                <StatCard label="In transit" value={sum?.in_transit ?? '—'} />
                <StatCard label="Overdue" value={sum?.overdue ?? '—'} tone={sum?.overdue ? 'text-(--cms-danger)' : ''} note={list.data ? `More than ${list.data.overdue_days} days in transit` : undefined} />
                <StatCard label="Declined, to return" value={sum?.declined ?? '—'} />
            </div>
            <Toolbar>
                <Input label="Search" value={f.search} onChange={(x) => setFilter({ search: x })} placeholder="Transfer number or reference" className="min-w-40 flex-1" />
                <Select label="Status" value={f.status} onChange={(x) => setFilter({ status: x })} options={['awaiting_approval', 'approved', 'in_transit', 'received', 'rejected', 'withdrawn', 'declined', 'returned'].map((s) => ({ value: s, label: statusLabel(s) }))} placeholder="All" className="min-w-36" />
                <Select label="Direction" value={f.direction} onChange={(x) => setFilter({ direction: x })} options={Object.entries(directions).map(([value, label]) => ({ value, label }))} placeholder="All" className="min-w-40" />
                <Select label="Overdue" value={f.overdue} onChange={(x) => setFilter({ overdue: x })} options={[{ value: 'true', label: 'Overdue only' }]} placeholder="All" className="min-w-32" />
                <Input label="From" type="date" value={f.from} onChange={(x) => setFilter({ from: x })} />
                <Input label="To" type="date" value={f.to} onChange={(x) => setFilter({ to: x })} />
                <InventoryExport report="transfers" params={f} notify={notify} />
            </Toolbar>
            {list.error ? <ErrorNotice message={list.error} onRetry={list.reload} /> : list.loading ? <Skeleton /> : (
                <>
                    <DataTable rows={list.data.rows} onRow={(r) => setOpen(r.id)} empty={{ title: 'No transfers', text: 'Transfers between warehouses and site stores appear here.' }} cols={[
                        { h: 'Transfer', f: (r) => <span className="font-semibold text-(--cms-ink)">{r.transfer_no}</span> },
                        { h: 'Date', f: (r) => formatDate(r.transfer_date) },
                        { h: 'From → To', f: (r) => `${r.from_name} → ${r.to_name}` },
                        { h: 'Materials', f: (r) => r.materials_text ?? '—' },
                        { h: 'Requested by', f: (r) => r.requested_by_name },
                        { h: 'In transit', f: (r) => (r.days_in_transit === null || r.days_in_transit === undefined ? '—' : <>{r.days_in_transit} d{r.overdue && <> <Badge tone="danger">Overdue</Badge></>}</>) },
                        ...(canSeeCost ? [{ h: 'Value', right: true, f: (r) => money(r.total_value) }] : []),
                        { h: 'Status', f: (r) => <StatusBadge status={r.status} /> },
                    ]} />
                    <Pager total={list.data.total} page={page} limit={25} onPage={setPage} />
                </>
            )}
            {open && <TransferDialog id={open} canSeeCost={canSeeCost} onClose={() => setOpen(null)} onChanged={() => { list.reload(); onChanged(); }} />}
        </div>
    );
};

export default InventoryTransfers;
