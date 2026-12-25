import { useState } from 'react';
import Button from '../Button';
import { formatDate } from '../projects/projectFormat';
import { Dialog, ErrorNotice, FormError, StatCard } from '../projects/projectUi';
import { useResource, useSubmit } from '../projects/projectHooks';
import { inventoryApi } from './inventoryApi';
import { money } from './inventoryFormat';
import { DataTable, Pager, Select, Skeleton, StatusBadge, TextArea, Toolbar } from './inventoryUi';
import InventoryExport from './InventoryExport';
import { tr, useLanguage } from '../../../i18n';

const LABEL = { get approve() { return tr('common:shared.approve'); }, get reject() { return tr('common:shared.reject'); }, get withdraw() { return tr('inventory:InventoryApprovals.withdraw'); } };

const DecisionDialog = ({ row, action, onClose, onDone }) => {
    useLanguage();
    const [notes, setNotes] = useState('');
    const { busy, error, run } = useSubmit(onDone);
    return (
        <Dialog id="decision-title" title={`${LABEL[action]} · ${row.request_no}`} onClose={onClose} footer={<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} /><Button text={busy ? tr('common:shared.working') : LABEL[action]} variant={action === 'reject' ? 'danger' : 'primary'} disabled={busy || (action === 'reject' && !notes.trim())} onClick={() => run(() => inventoryApi.decide(row.request_type, row.id, action, { notes }))} /></>}>
            <p>{tr(row.request_type === 'issue' ? 'inventory:msg.issueRequest' : 'inventory:msg.transferRequest', { name: row.requested_by_name, materials: row.materials_text })}</p>
            {action === 'approve' && <p className="text-(--cms-muted)">{row.request_type === 'issue' ? tr('inventory:InventoryApprovals.approvingPostsTheIssueNow') : tr('inventory:InventoryApprovals.approvingAllowsTheStockTo')}</p>}
            <TextArea label={action === 'reject' ? tr('inventory:InventoryApprovals.reasonForRejecting') : tr('common:shared.notesOptional')} value={notes} onChange={setNotes} />
            <FormError message={error} />
        </Dialog>
    );
};

const InventoryApprovals = ({ notify, canSeeCost, refreshKey, onChanged }) => {
    useLanguage();
    const [type, setType] = useState('');
    const [page, setPage] = useState(1);
    const [dialog, setDialog] = useState(null);
    const list = useResource((s) => inventoryApi.approvals({ type, page, limit: 25 }, s), [type, page, refreshKey]);
    return (
        <div className="flex min-w-0 flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3"><StatCard label={tr('inventory:InventoryApprovals.waitingForADecision')} value={list.data?.total ?? '—'} note={tr('inventory:InventoryApprovals.materialIssuesAndTransfers')} /></div>
            <Toolbar>
                <Select label={tr('inventory:InventoryApprovals.requestType')} value={type} onChange={(x) => { setType(x); setPage(1); }} options={[{ value: 'issue', label: tr('inventory:InventoryApprovals.materialIssues') }, { value: 'transfer', label: tr('inventory:InventoryApprovals.transfers') }]} placeholder={tr('inventory:InventoryApprovals.allRequests')} className="min-w-44" />
                <InventoryExport report="approvals" params={{ type }} notify={notify} />
            </Toolbar>
            {list.error ? <ErrorNotice message={list.error} onRetry={list.reload} /> : list.loading ? <Skeleton /> : (
                <>
                    <DataTable rows={list.data.rows} rowKey={(r) => `${r.request_type}-${r.id}`} empty={{ title: tr('inventory:InventoryApprovals.nothingIsWaiting'), text: tr('inventory:InventoryApprovals.requestsFromSiteEngineersProject') }} cols={[
                        { h: tr('common:more.t4aed03ca'), f: (r) => <div><p className="font-semibold text-(--cms-ink)">{r.request_no}</p><p className="text-xs text-(--cms-muted)">{r.request_type === 'issue' ? tr('inventory:InventoryApprovals.issue') : tr('inventory:InventoryApprovals.transfer')} · {formatDate(r.request_date)}</p></div> },
                        { h: tr('common:more.t5108c2f7'), f: (r) => r.requested_by_name },
                        { h: tr('common:more.tf6f4da8d'), f: (r) => r.project_name ?? '—' },
                        { h: tr('common:more.t0fa1a303'), f: (r) => (r.destination ? `${r.source} → ${r.destination}` : r.source) },
                        { h: tr('common:more.t2402ea36'), f: (r) => r.materials_text },
                        ...(canSeeCost ? [{ h: tr('common:more.td84cf9c8'), right: true, f: (r) => money(r.estimated_value) }] : []),
                        { h: tr('common:more.tbae7d5be'), f: (r) => <StatusBadge status={r.status} /> },
                        { h: tr('common:more.t97c89a4d'), f: (r) => (r.actions.length ? <div className="flex flex-wrap gap-2">{r.actions.map((a) => <Button key={a} text={LABEL[a]} variant={a === 'approve' ? 'primary' : 'secondary'} onClick={() => setDialog({ row: r, action: a })} />)}</div> : <span className="text-xs text-(--cms-muted)">{tr('inventory:InventoryApprovals.viewOnly')}</span>) },
                    ]} />
                    <Pager total={list.data.total} page={page} limit={25} onPage={setPage} />
                </>
            )}
            {dialog && <DecisionDialog row={dialog.row} action={dialog.action} onClose={() => setDialog(null)} onDone={() => { setDialog(null); notify(`${dialog.row.request_no}: ${LABEL[dialog.action].toLowerCase()} recorded`); list.reload(); onChanged(); }} />}
        </div>
    );
};

export default InventoryApprovals;
