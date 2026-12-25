import { tv } from '../../../i18n/values';
import { useState } from 'react';
import Button from '../Button';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Badge, ConfirmDialog, Dialog, EmptyPanel, ErrorNotice, FormError, StatCard } from '../projects/projectUi';
import { vendorApi } from './procurementApi';
import { INR, cap, tone } from './procurementFormat';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';

const Table = ({ title, rows, cols }) => {
    useLanguage();
    return (
    <div className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold text-(--cms-muted)">{title}</h3>
        {rows?.length ? (
            <div className="cms-panel overflow-x-auto"><table className="w-full min-w-[420px] text-start text-[13px]">
                <thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)">{cols.map((c) => <th key={c.k} className="px-3 py-2">{c.h}</th>)}</tr></thead>
                <tbody>{rows.map((r) => <tr key={r.id} className="border-b border-(--cms-line) last:border-0">{cols.map((c) => <td key={c.k} className="px-3 py-2">{c.f ? c.f(r) : r[c.k]}</td>)}</tr>)}</tbody>
            </table></div>
        ) : <p className="text-[13px] text-(--cms-muted)">{tr('procurement:VendorOverviewDialog.noneYet')}</p>}
    </div>
);
};

// Vendor profile: everything shown here is loaded from the vendor overview endpoint (linked quotations, POs, projects and balances).
const VendorOverviewDialog = ({ vendorId, onClose, onEdit, onChanged }) => {
    useLanguage();
    const { can } = usePermissions();
    const { data, error, loading, reload } = useResource((signal) => vendorApi.overview(vendorId, signal), [vendorId]);
    const [confirm, setConfirm] = useState(null);
    const [reason, setReason] = useState('');
    const status = useSubmit(() => { setConfirm(null); setReason(''); });
    const change = (to) => status.run(async () => { await vendorApi.setStatus(vendorId, to, reason || undefined); reload(); onChanged(); });
    const del = useSubmit(() => { onChanged(); onClose(); });
    const v = data?.vendor;
    return (
        <Dialog id="vendor-overview" title={v?.name ?? tr('common:shared.vendor')} wide onClose={onClose}>
            {loading && <p className="text-(--cms-muted)">{tr('common:shared.loading')}</p>}
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {v && (
                <>
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={tone(v.status)}>{tv(cap(v.status))}</Badge><Badge>{cap(v.vendor_type)}</Badge>
                        <Badge tone={tone(v.insurance_status)}>{tr('procurement:VendorOverviewDialog.insurance')} {tv(cap(v.insurance_status))}{v.insurance_expiry ? ` (${v.insurance_expiry})` : ''}</Badge>
                    </div>
                    <dl className="grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2">
                        {[['Trade', v.trade], ['Contact', v.contact_person], ['Mobile', v.phone], ['Email', v.email], [tr('common:more.t68f57528'), v.tax_id], ['Address', v.address], ['Notes', v.notes]].map(([k, val]) => (
                            <div key={k} className="flex justify-between gap-3 border-b border-(--cms-line) py-1"><dt className="text-(--cms-muted)">{k}</dt><dd className="min-w-0 break-words text-end font-medium text-(--cms-ink)">{val || '—'}</dd></div>
                        ))}
                    </dl>
                    {data.totals && (
                        <div className="grid gap-3 sm:grid-cols-3">
                            <StatCard label={tr('procurement:VendorOverviewDialog.issuedPoTotal')} value={INR(data.totals.issued_po_total)} />
                            <StatCard label={tr('common:shared.paid')} value={INR(data.totals.paid_total)} />
                            <StatCard label={tr('common:shared.outstanding')} value={INR(data.totals.outstanding)} />
                        </div>
                    )}
                    {data.quotations ? (
                        <>
                            <Table title={tr('common:shared.projects')} rows={data.projects} cols={[{ k: 'name', h: tr('common:more.tf6f4da8d') }]} />
                            <Table title={tr('procurement:VendorOverviewDialog.quotations')} rows={data.quotations} cols={[{ k: 'quote_no', h: tr('common:more.tb8b9f136') }, { k: 'project_name', h: tr('common:more.tf6f4da8d') }, { k: 'status', h: tr('common:more.tbae7d5be'), f: (r) => cap(r.status) }, { k: 'grand_total', h: tr('common:more.tb25928c6'), f: (r) => INR(r.grand_total) }]} />
                            <Table title={tr('procurement:VendorOverviewDialog.purchaseOrders')} rows={data.purchase_orders} cols={[{ k: 'po_no', h: tr('common:more.tb8b9f136'), f: (r) => r.po_no ?? tr('common:more.t23d33e22') }, { k: 'project_name', h: tr('common:more.tf6f4da8d') }, { k: 'status', h: tr('common:more.tbae7d5be'), f: (r) => cap(r.status) }, { k: 'grand_total', h: tr('common:more.tb25928c6'), f: (r) => INR(r.grand_total) }, ...(data.totals ? [{ k: 'paid_total', h: tr('common:more.tdc9d4584'), f: (r) => INR(r.paid_total) }] : [])]} />
                        </>
                    ) : <p className="text-[13px] text-(--cms-muted)">{tr('procurement:VendorOverviewDialog.commercialHistoryIsVisibleTo')}</p>}
                    <Table title={tr('procurement:VendorOverviewDialog.subcontracts')} rows={data.subcontracts} cols={[{ k: 'ref', h: tr('common:more.tc89dd33c') }, { k: 'project_name', h: tr('common:more.tf6f4da8d') }, { k: 'status', h: tr('common:more.tbae7d5be'), f: (r) => cap(r.status) }]} />
                    <div className="flex flex-wrap gap-2 border-t border-(--cms-line) pt-3">
                        {(data.can_edit && can('vendors.manage')) && <Button text={tr('common:shared.edit')} variant="secondary" onClick={() => onEdit(v)} />}
                        {(data.can_edit && can('vendors.manage')) && v.status === 'active' && <Button text={tr('common:shared.deactivate')} variant="secondary" onClick={() => setConfirm('inactive')} />}
                        {(data.can_edit && can('vendors.manage')) && v.status === 'inactive' && <Button text={tr('common:shared.activate')} variant="secondary" onClick={() => change('active')} />}
                        {(data.can_blacklist && can('vendors.manage')) && v.status !== 'blacklisted' && <Button text={tr('procurement:VendorOverviewDialog.blacklist')} variant="danger" onClick={() => setConfirm('blacklisted')} />}
                        {(data.can_blacklist && can('vendors.manage')) && v.status === 'blacklisted' && <Button text={tr('procurement:VendorOverviewDialog.reinstate')} variant="secondary" onClick={() => change('active')} />}
                        {(data.can_delete && can('vendors.manage')) && <Button text={tr('common:shared.delete')} variant="danger" onClick={() => setConfirm('delete')} />}
                    </div>
                    <FormError message={status.error} />
                </>
            )}
            {confirm && confirm !== 'delete' && (
                <ConfirmDialog id="vendor-status" title={confirm === 'blacklisted' ? tr('procurement:VendorOverviewDialog.blacklistVendor') : tr('procurement:VendorOverviewDialog.deactivateVendor')} confirmText={tr('common:more.t04a21221')} busy={status.busy} error={status.error} onConfirm={() => change(confirm)} onCancel={() => setConfirm(null)}>
                    <p>{confirm === 'blacklisted' ? tr('procurement:VendorOverviewDialog.aBlacklistedVendorCannotReceive') : tr('procurement:VendorOverviewDialog.anInactiveVendorCannotBe')}</p>
                    {confirm === 'blacklisted' && <input className="cms-panel w-full px-3 py-2" placeholder={tr('common:shared.reasonRequired')} value={reason} onChange={(e) => setReason(e.target.value)} />}
                </ConfirmDialog>
            )}
            {confirm === 'delete' && (
                <ConfirmDialog id="vendor-delete" title={tr('procurement:VendorOverviewDialog.deleteVendor')} confirmText={tr('common:more.tf6fdbe48')} busy={del.busy} error={del.error} onConfirm={() => del.run(() => vendorApi.remove(vendorId))} onCancel={() => setConfirm(null)}>
                    <p>{tr('procurement:VendorOverviewDialog.thisPermanentlyRemovesTheVendor')}</p>
                </ConfirmDialog>
            )}
            {!loading && !error && !v && <EmptyPanel title={tr('procurement:VendorOverviewDialog.vendorNotFound')} />}
        </Dialog>
    );
};
export default VendorOverviewDialog;
