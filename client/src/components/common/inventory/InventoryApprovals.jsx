import { useState } from 'react';
import Button from '../Button';
import { formatDate } from '../projects/projectFormat';
import { Dialog, ErrorNotice, FormError, StatCard } from '../projects/projectUi';
import { useResource, useSubmit } from '../projects/projectHooks';
import { inventoryApi } from './inventoryApi';
import { money } from './inventoryFormat';
import { DataTable, Pager, Select, Skeleton, StatusBadge, TextArea, Toolbar } from './inventoryUi';
import InventoryExport from './InventoryExport';

const LABEL = { approve: 'Approve', reject: 'Reject', withdraw: 'Withdraw' };

const DecisionDialog = ({ row, action, onClose, onDone }) => {
    const [notes, setNotes] = useState('');
    const { busy, error, run } = useSubmit(onDone);
    return (
        <Dialog id="decision-title" title={`${LABEL[action]} · ${row.request_no}`} onClose={onClose} footer={<><Button text="Cancel" variant="secondary" onClick={onClose} /><Button text={busy ? 'Working…' : LABEL[action]} variant={action === 'reject' ? 'danger' : 'primary'} disabled={busy || (action === 'reject' && !notes.trim())} onClick={() => run(() => inventoryApi.decide(row.request_type, row.id, action, { notes }))} /></>}>
            <p>{row.request_type === 'issue' ? 'Material issue' : 'Stock transfer'} requested by {row.requested_by_name}: {row.materials_text}.</p>
            {action === 'approve' && <p className="text-(--cms-muted)">{row.request_type === 'issue' ? 'Approving posts the issue now: the stock is consumed at its current weighted-average cost and the project consumption is updated. No cash entry is created.' : 'Approving allows the stock to be dispatched. No cost or cash entry is created.'}</p>}
            <TextArea label={action === 'reject' ? 'Reason for rejecting' : 'Notes (optional)'} value={notes} onChange={setNotes} />
            <FormError message={error} />
        </Dialog>
    );
};

const InventoryApprovals = ({ notify, canSeeCost, refreshKey, onChanged }) => {
    const [type, setType] = useState('');
    const [page, setPage] = useState(1);
    const [dialog, setDialog] = useState(null);
    const list = useResource((s) => inventoryApi.approvals({ type, page, limit: 25 }, s), [type, page, refreshKey]);
    return (
        <div className="flex min-w-0 flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3"><StatCard label="Waiting for a decision" value={list.data?.total ?? '—'} note="Material issues and transfers" /></div>
            <Toolbar>
                <Select label="Request type" value={type} onChange={(x) => { setType(x); setPage(1); }} options={[{ value: 'issue', label: 'Material issues' }, { value: 'transfer', label: 'Transfers' }]} placeholder="All requests" className="min-w-44" />
                <InventoryExport report="approvals" params={{ type }} notify={notify} />
            </Toolbar>
            {list.error ? <ErrorNotice message={list.error} onRetry={list.reload} /> : list.loading ? <Skeleton /> : (
                <>
                    <DataTable rows={list.data.rows} rowKey={(r) => `${r.request_type}-${r.id}`} empty={{ title: 'Nothing is waiting', text: 'Requests from site engineers, project managers and procurement officers appear here for approval.' }} cols={[
                        { h: 'Request', f: (r) => <div><p className="font-semibold text-(--cms-ink)">{r.request_no}</p><p className="text-xs text-(--cms-muted)">{r.request_type === 'issue' ? 'Issue' : 'Transfer'} · {formatDate(r.request_date)}</p></div> },
                        { h: 'Requested by', f: (r) => r.requested_by_name },
                        { h: 'Project', f: (r) => r.project_name ?? '—' },
                        { h: 'From → To', f: (r) => (r.destination ? `${r.source} → ${r.destination}` : r.source) },
                        { h: 'Materials', f: (r) => r.materials_text },
                        ...(canSeeCost ? [{ h: 'Est. value', right: true, f: (r) => money(r.estimated_value) }] : []),
                        { h: 'Status', f: (r) => <StatusBadge status={r.status} /> },
                        { h: 'Action', f: (r) => (r.actions.length ? <div className="flex flex-wrap gap-2">{r.actions.map((a) => <Button key={a} text={LABEL[a]} variant={a === 'approve' ? 'primary' : 'secondary'} onClick={() => setDialog({ row: r, action: a })} />)}</div> : <span className="text-xs text-(--cms-muted)">View only</span>) },
                    ]} />
                    <Pager total={list.data.total} page={page} limit={25} onPage={setPage} />
                </>
            )}
            {dialog && <DecisionDialog row={dialog.row} action={dialog.action} onClose={() => setDialog(null)} onDone={() => { setDialog(null); notify(`${dialog.row.request_no}: ${LABEL[dialog.action].toLowerCase()} recorded`); list.reload(); onChanged(); }} />}
        </div>
    );
};

export default InventoryApprovals;
