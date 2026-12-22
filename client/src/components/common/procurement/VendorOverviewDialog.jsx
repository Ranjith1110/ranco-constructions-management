import { useState } from 'react';
import Button from '../Button';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Badge, ConfirmDialog, Dialog, EmptyPanel, ErrorNotice, FormError, StatCard } from '../projects/projectUi';
import { vendorApi } from './procurementApi';
import { INR, cap, tone } from './procurementFormat';
import { usePermissions } from '../permissions/permissionContext';

const Table = ({ title, rows, cols }) => (
    <div className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold text-(--cms-muted)">{title}</h3>
        {rows?.length ? (
            <div className="cms-panel overflow-x-auto"><table className="w-full min-w-[420px] text-left text-[13px]">
                <thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)">{cols.map((c) => <th key={c.k} className="px-3 py-2">{c.h}</th>)}</tr></thead>
                <tbody>{rows.map((r) => <tr key={r.id} className="border-b border-(--cms-line) last:border-0">{cols.map((c) => <td key={c.k} className="px-3 py-2">{c.f ? c.f(r) : r[c.k]}</td>)}</tr>)}</tbody>
            </table></div>
        ) : <p className="text-[13px] text-(--cms-muted)">None yet.</p>}
    </div>
);

// Vendor profile: everything shown here is loaded from the vendor overview endpoint (linked quotations, POs, projects and balances).
const VendorOverviewDialog = ({ vendorId, onClose, onEdit, onChanged }) => {
    const { can } = usePermissions();
    const { data, error, loading, reload } = useResource((signal) => vendorApi.overview(vendorId, signal), [vendorId]);
    const [confirm, setConfirm] = useState(null);
    const [reason, setReason] = useState('');
    const status = useSubmit(() => { setConfirm(null); setReason(''); });
    const change = (to) => status.run(async () => { await vendorApi.setStatus(vendorId, to, reason || undefined); reload(); onChanged(); });
    const del = useSubmit(() => { onChanged(); onClose(); });
    const v = data?.vendor;
    return (
        <Dialog id="vendor-overview" title={v?.name ?? 'Vendor'} wide onClose={onClose}>
            {loading && <p className="text-(--cms-muted)">Loading…</p>}
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {v && (
                <>
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={tone(v.status)}>{cap(v.status)}</Badge><Badge>{cap(v.vendor_type)}</Badge>
                        <Badge tone={tone(v.insurance_status)}>Insurance: {cap(v.insurance_status)}{v.insurance_expiry ? ` (${v.insurance_expiry})` : ''}</Badge>
                    </div>
                    <dl className="grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2">
                        {[['Trade', v.trade], ['Contact', v.contact_person], ['Mobile', v.phone], ['Email', v.email], ['GST / tax ID', v.tax_id], ['Address', v.address], ['Notes', v.notes]].map(([k, val]) => (
                            <div key={k} className="flex justify-between gap-3 border-b border-(--cms-line) py-1"><dt className="text-(--cms-muted)">{k}</dt><dd className="min-w-0 break-words text-right font-medium text-(--cms-ink)">{val || '—'}</dd></div>
                        ))}
                    </dl>
                    {data.totals && (
                        <div className="grid gap-3 sm:grid-cols-3">
                            <StatCard label="Issued PO total" value={INR(data.totals.issued_po_total)} />
                            <StatCard label="Paid" value={INR(data.totals.paid_total)} />
                            <StatCard label="Outstanding" value={INR(data.totals.outstanding)} />
                        </div>
                    )}
                    {data.quotations ? (
                        <>
                            <Table title="Projects" rows={data.projects} cols={[{ k: 'name', h: 'Project' }]} />
                            <Table title="Quotations" rows={data.quotations} cols={[{ k: 'quote_no', h: 'No.' }, { k: 'project_name', h: 'Project' }, { k: 'status', h: 'Status', f: (r) => cap(r.status) }, { k: 'grand_total', h: 'Total', f: (r) => INR(r.grand_total) }]} />
                            <Table title="Purchase orders" rows={data.purchase_orders} cols={[{ k: 'po_no', h: 'No.', f: (r) => r.po_no ?? 'Draft' }, { k: 'project_name', h: 'Project' }, { k: 'status', h: 'Status', f: (r) => cap(r.status) }, { k: 'grand_total', h: 'Total', f: (r) => INR(r.grand_total) }, ...(data.totals ? [{ k: 'paid_total', h: 'Paid', f: (r) => INR(r.paid_total) }] : [])]} />
                        </>
                    ) : <p className="text-[13px] text-(--cms-muted)">Commercial history is visible to procurement and finance roles only.</p>}
                    <Table title="Subcontracts" rows={data.subcontracts} cols={[{ k: 'ref', h: 'Ref' }, { k: 'project_name', h: 'Project' }, { k: 'status', h: 'Status', f: (r) => cap(r.status) }]} />
                    <div className="flex flex-wrap gap-2 border-t border-(--cms-line) pt-3">
                        {(data.can_edit && can('vendors.manage')) && <Button text="Edit" variant="secondary" onClick={() => onEdit(v)} />}
                        {(data.can_edit && can('vendors.manage')) && v.status === 'active' && <Button text="Deactivate" variant="secondary" onClick={() => setConfirm('inactive')} />}
                        {(data.can_edit && can('vendors.manage')) && v.status === 'inactive' && <Button text="Activate" variant="secondary" onClick={() => change('active')} />}
                        {(data.can_blacklist && can('vendors.manage')) && v.status !== 'blacklisted' && <Button text="Blacklist" variant="danger" onClick={() => setConfirm('blacklisted')} />}
                        {(data.can_blacklist && can('vendors.manage')) && v.status === 'blacklisted' && <Button text="Reinstate" variant="secondary" onClick={() => change('active')} />}
                        {(data.can_delete && can('vendors.manage')) && <Button text="Delete" variant="danger" onClick={() => setConfirm('delete')} />}
                    </div>
                    <FormError message={status.error} />
                </>
            )}
            {confirm && confirm !== 'delete' && (
                <ConfirmDialog id="vendor-status" title={confirm === 'blacklisted' ? 'Blacklist vendor' : 'Deactivate vendor'} confirmText="Confirm" busy={status.busy} error={status.error} onConfirm={() => change(confirm)} onCancel={() => setConfirm(null)}>
                    <p>{confirm === 'blacklisted' ? 'A blacklisted vendor cannot receive quotations, orders or subcontracts.' : 'An inactive vendor cannot be chosen for new quotations.'}</p>
                    {confirm === 'blacklisted' && <input className="cms-panel w-full px-3 py-2" placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />}
                </ConfirmDialog>
            )}
            {confirm === 'delete' && (
                <ConfirmDialog id="vendor-delete" title="Delete vendor" confirmText="Delete" busy={del.busy} error={del.error} onConfirm={() => del.run(() => vendorApi.remove(vendorId))} onCancel={() => setConfirm(null)}>
                    <p>This permanently removes the vendor. Vendors with quotations, orders, subcontracts or bids cannot be deleted; deactivate them instead.</p>
                </ConfirmDialog>
            )}
            {!loading && !error && !v && <EmptyPanel title="Vendor not found" />}
        </Dialog>
    );
};
export default VendorOverviewDialog;
