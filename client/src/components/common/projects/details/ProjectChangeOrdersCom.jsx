import { useState } from 'react';
import { FiChevronDown, FiChevronUp, FiDownload, FiFileText, FiPaperclip } from 'react-icons/fi';
import Button from '../../Button';
import { useDebounced } from '../../leads/leadHooks';
import { CHANGE_ORDER_STATUS, CO_CATEGORIES } from '../projectConstants';
import { formatDate, formatDateTime, formatINR } from '../projectFormat';
import { projectApi } from '../projectApi';
import { openBlob, saveBlob } from '../projectDownload';
import { messageOf, useBlobUrl, useResource } from '../projectHooks';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect, StatCard } from '../projectUi';
import { ApproveDialog, ChangeOrderFormDialog, NoteDialog, PaymentDialog, ReviseDialog } from './ChangeOrderDialogs';
import { tr, useLanguage } from '../../../../i18n';
import { tv } from '../../../../i18n/values';

const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatINR(Math.abs(n))}`;
const days = (n) => `${n > 0 ? '+' : ''}${n} day${Math.abs(n) === 1 ? '' : 's'}`;
const pillClasses = 'flex items-center gap-1.5 rounded-md border border-(--cms-line) bg-(--cms-surface) px-3 py-1.5 text-xs font-bold text-(--cms-ink-2) transition-colors hover:bg-(--cms-hover) disabled:opacity-60';

const ImageThumb = ({ projectId, coId, file }) => {
    useLanguage();
    const { url } = useBlobUrl((signal) => projectApi.changeOrderFile(projectId, coId, file.id, signal), [projectId, coId, file.id]);
    return url ? <img src={url} alt={file.file_name} className="h-full w-full object-cover" /> : <FiFileText size={22} className="text-(--cms-muted)" />;
};

const Attachment = ({ projectId, coId, file }) => {
    useLanguage();
    const open = async () => openBlob(await projectApi.changeOrderFile(projectId, coId, file.id));
    return (
        <button type="button" onClick={open} aria-label={tr('projects:ProjectChangeOrdersCom.open', { file_name: file.file_name })} className="flex w-28 flex-col gap-1 text-start">
            <span className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-lg border border-(--cms-line) bg-(--cms-subtle)">
                {file.mime_type.startsWith('image/') ? <ImageThumb projectId={projectId} coId={coId} file={file} /> : <FiFileText size={22} className="text-(--cms-muted)" />}
            </span>
            <span className="truncate text-[11px] text-(--cms-muted)">{file.file_name}</span>
        </button>
    );
};

const Section = ({ title, children }) => {
    useLanguage();
    return (
    <div className="mt-4 flex flex-col gap-2">
        <h5 className="text-xs font-semibold text-(--cms-muted)">{title}</h5>
        {children}
    </div>
);
};

const Details = ({ projectId, co, caps, act }) => {
    useLanguage();
    const { data, error, loading } = useResource((signal) => projectApi.changeOrder(projectId, co.id, signal), [projectId, co.id, co.version, co.received_amount]);
    if (error) return <p className="text-[13px] text-(--cms-danger)">{error}</p>;
    if (loading || !data) return <p className="text-[13px] text-(--cms-muted)" role="status">{tr('common:shared.loading')}</p>;
    const d = data.change_order;
    const actions = [];
    if (caps.can_manage && d.status === 'draft') actions.push(['edit', 'Edit Draft', 'secondary'], ['submit', tr('common:more.t123f6c26'), 'primary']);
    if (d.status === 'pending_review') {
        if (caps.can_approve) actions.push(['approve', 'Approve', 'primary']);
        if (caps.can_manage) actions.push(['revision', 'Request Revision', 'secondary'], ['reject', 'Reject', 'danger']);
    }
    if (caps.can_manage && d.status === 'revision_requested') actions.push(['revise', 'Revise Estimate', 'primary'], ['resubmit', tr('common:more.t3e92303d'), 'secondary']);
    if (caps.can_pay && d.status === 'approved' && d.remaining_receivable > 0) actions.push(['pay', 'Record Payment', 'primary']);
    return (
        <div className="border-t border-(--cms-line) p-4">
            {d.scope_description ? <p className="whitespace-pre-wrap break-words text-[13px] text-(--cms-ink-2)">{d.scope_description}</p> : <p className="text-[13px] text-(--cms-muted)">{tr('projects:ProjectChangeOrdersCom.noScopeDescription')}</p>}
            {d.status === 'revision_requested' && d.revision_comment && <p className="mt-3 rounded-lg border border-(--cms-warning-line) bg-(--cms-warning-bg) p-3 text-[13px] text-(--cms-ink-2)"><span className="font-semibold">{tr('projects:ProjectChangeOrdersCom.revisionRequested')}</span> {d.revision_comment}</p>}
            {d.status === 'rejected' && d.rejected_reason && <p className="mt-3 rounded-lg border border-(--cms-danger-line) bg-(--cms-danger-bg) p-3 text-[13px] text-(--cms-ink-2)"><span className="font-semibold">{tr('projects:ProjectChangeOrdersCom.rejected')}</span> {d.rejected_reason}</p>}
            {d.status === 'approved' && (
                <p className="mt-3 rounded-lg border border-(--cms-success-line) bg-(--cms-success-bg) p-3 text-[13px] text-(--cms-ink-2)">
                    <span className="font-semibold">{tr('common:shared.approved')}</span> {tr('projects:msg.approvedEstimate', { version: d.approved_version, amount: signed(d.approved_amount), name: d.approved_by_name ?? tr('attendance:msg.anAdministrator'), date: formatDateTime(d.approved_at) })} <span className="text-(--cms-muted)">{d.approval_note}</span>
                </p>
            )}
            {d.attachments.length > 0 && (
                <Section title={tr('projects:ProjectChangeOrdersCom.photosDrawings', { count: d.attachments.length })}>
                    <div className="flex flex-wrap gap-3">{d.attachments.map((f) => <Attachment key={f.id} projectId={projectId} coId={d.id} file={f} />)}</div>
                </Section>
            )}
            <Section title={tr('projects:ProjectChangeOrdersCom.estimateHistory')}>
                <ol className="flex flex-col gap-1.5">
                    {[...d.estimates].reverse().map((e) => (
                        <li key={e.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-2 text-[12px] text-(--cms-ink-2)">
                            <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="font-bold">v{e.version_no}</span><span className="tabular-nums">{signed(e.amount)}</span><span className="text-(--cms-muted)">{days(e.time_impact_days)}</span>{e.reason && <span className="italic text-(--cms-muted)">“{e.reason}”</span>}{d.approved_version === e.version_no && <Badge tone="success">{tr('common:shared.approved')}</Badge>}</span>
                            <span className="text-(--cms-muted)">{e.created_by_name ?? '—'} · {formatDate(e.created_at)}</span>
                        </li>
                    ))}
                </ol>
            </Section>
            {d.status === 'approved' && d.approved_amount > 0 && (
                <Section title={tr('projects:ProjectChangeOrdersCom.payments')}>
                    <div className="grid grid-cols-3 gap-2 text-[12px]">
                        <div><p className="text-(--cms-muted)">{tr('common:shared.approved')}</p><p className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(d.approved_amount)}</p></div>
                        <div><p className="text-(--cms-muted)">{tr('projects:ProjectChangeOrdersCom.totalReceived')}</p><p className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(d.received_amount)}</p></div>
                        <div><p className="text-(--cms-muted)">{tr('projects:ProjectChangeOrdersCom.remainingReceivable')}</p><p className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(d.remaining_receivable)}</p></div>
                    </div>
                    {d.receipts.length === 0 ? <p className="text-[12px] text-(--cms-muted)">{tr('projects:ProjectChangeOrdersCom.noPaymentHasBeenReceived')}</p> : (
                        <div className="custom-scrollbar overflow-x-auto">
                            <table className="w-full min-w-[32rem] text-start text-[12px]">
                                <thead className="text-(--cms-muted)"><tr><th className="py-1 pe-3 font-semibold">{tr('common:shared.date')}</th><th className="py-1 pe-3 font-semibold">{tr('common:shared.voucher')}</th><th className="py-1 pe-3 font-semibold">{tr('projects:ProjectChangeOrdersCom.mode')}</th><th className="py-1 pe-3 font-semibold">{tr('common:shared.reference')}</th><th className="py-1 pe-3 text-end font-semibold">{tr('common:shared.amount')}</th><th className="py-1 font-semibold">{tr('projects:ProjectChangeOrdersCom.by2')}</th></tr></thead>
                                <tbody>{d.receipts.map((r) => <tr key={r.id} className="border-t border-(--cms-line) text-(--cms-ink-2)"><td className="py-1.5 pe-3">{formatDate(r.paid_on)}</td><td className="pe-3">{r.voucher_no}</td><td className="pe-3">{tv(r.payment_mode)}</td><td className="pe-3">{r.reference || '—'}</td><td className="pe-3 text-end tabular-nums">{formatINR(r.amount)}</td><td>{r.recorded_by_name ?? '—'}</td></tr>)}</tbody>
                            </table>
                        </div>
                    )}
                </Section>
            )}
            <Section title={tr('projects:ProjectChangeOrdersCom.activity')}>
                <ol className="flex flex-col gap-1.5 text-[12px]">
                    {d.activities.map((a) => <li key={a.id} className="text-(--cms-ink-2)"><span className="font-bold text-(--cms-ink)">{a.actor_name ?? tr('projects:ProjectChangeOrdersCom.system')}</span> — {a.note ?? a.action.replace(/_/g, ' ')} <span className="text-(--cms-muted)">{formatDateTime(a.created_at)}</span></li>)}
                </ol>
            </Section>
            {actions.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-(--cms-line) pt-4">
                    {actions.map(([key, text, variant]) => <Button key={key} text={text} variant={variant} onClick={() => act(key, d)} />)}
                </div>
            )}
        </div>
    );
};

const ProjectChangeOrdersCom = ({ project, phases, caps, onChanged, notify }) => {
    useLanguage();
    const [filters, setFilters] = useState({ search: '', phase_id: '', status: '', category: '' });
    const search = useDebounced(filters.search);
    const params = { search, phase_id: filters.phase_id, status: filters.status, category: filters.category };
    const { data, error, loading, reload } = useResource((signal) => projectApi.changeOrders(project.id, params, signal), [project.id, search, filters.phase_id, filters.status, filters.category]);
    const [openId, setOpenId] = useState(null);
    const [dialog, setDialog] = useState(null);
    const [busy, setBusy] = useState(false);
    const set = (patch) => setFilters((cur) => ({ ...cur, ...patch }));

    const saved = () => { reload(); onChanged(); };
    const act = async (key, co) => {
        if (['edit', 'approve', 'revision', 'reject', 'revise', 'pay'].includes(key)) return setDialog({ key, co });
        if (key === 'submit' || key === 'resubmit') {
            setBusy(true);
            try { await projectApi.changeOrderAction(project.id, co.id, 'submit'); notify(tr('projects:ProjectChangeOrdersCom.submittedForClientReview')); saved(); } catch (e) { notify(messageOf(e), 'error'); } finally { setBusy(false); }
        }
        return undefined;
    };
    const download = async (kind) => {
        try {
            const blob = await projectApi.changeOrderExport(project.id, kind, params);
            saveBlob(blob, `change-orders-${project.id}.${kind === 'excel' ? 'xlsx' : 'pdf'}`);
        } catch (e) { notify(messageOf(e), 'error'); }
    };

    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    const s = data?.summary;
    const list = data?.change_orders ?? [];
    const filtered = Boolean(search || filters.phase_id || filters.status || filters.category);
    const pct = s && s.original_contract > 0 ? Math.round((s.approved_variations / s.original_contract) * 1000) / 10 : 0;

    return (
        <div className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard label={tr('common:shared.originalContract')} value={s ? formatINR(s.original_contract) : '—'} note={tr('projects:ProjectChangeOrdersCom.projectBudgetBaseline')} />
                <StatCard label={tr('projects:ProjectChangeOrdersCom.approvedVariations')} value={s ? signed(s.approved_variations) : '—'} tone="text-(--cms-warning)" note={s ? tr('common:more.t777cd044', { length: list.filter((c) => c.status === 'approved').length, value: pct > 0 ? '+' : '', pct }) : undefined} />
                <StatCard label={tr('projects:ProjectChangeOrdersCom.revisedContractValue')} value={s ? formatINR(s.revised_contract) : '—'} tone="text-(--cms-accent-text)" />
                <StatCard label={tr('projects:ProjectChangeOrdersCom.pendingReview')} value={s ? formatINR(s.pending_review_amount) : '—'} tone="text-(--cms-info)" note={tr('projects:ProjectChangeOrdersCom.notPartOfTheRevised')} />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-(--cms-line) pb-4">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-(--cms-muted)"><FiFileText size={12} /> {tr('projects:ProjectChangeOrdersCom.changeOrders', { count: list.length })}</h3>
                <div className="flex flex-wrap items-center gap-2">
                    <input aria-label={tr('projects:ProjectChangeOrdersCom.searchChangeOrders')} placeholder={tr('projects:ProjectChangeOrdersCom.searchReferenceOrTitle')} value={filters.search} onChange={(e) => set({ search: e.target.value })} className="cms-field-control h-9 w-44 text-[13px]" />
                    <FilterSelect ariaLabel={tr('common:more.tf6371a49')} value={filters.phase_id} onChange={(phase_id) => set({ phase_id })} options={[{ value: '', label: tr('projects:ProjectChangeOrdersCom.allPhases') }, ...phases.map((p) => ({ value: String(p.id), label: p.name }))]} />
                    <FilterSelect ariaLabel={tr('common:more.tbae7d5be')} value={filters.status} onChange={(status) => set({ status })} options={[{ value: '', label: tr('common:shared.allStatuses') }, ...Object.entries(CHANGE_ORDER_STATUS).map(([value, { label }]) => ({ value, label }))]} />
                    <FilterSelect ariaLabel={tr('common:more.ta3c686e7')} value={filters.category} onChange={(category) => set({ category })} options={[{ value: '', label: tr('common:shared.allCategories') }, ...CO_CATEGORIES.map((c) => ({ value: c, label: c }))]} />
                    <button type="button" className={pillClasses} onClick={() => download('pdf')}><FiDownload size={12} /> PDF</button>
                    <button type="button" className={pillClasses} onClick={() => download('excel')}><FiDownload size={12} /> {tr('projects:ProjectChangeOrdersCom.excel')}</button>
                    {caps.can_manage && <Button text={tr('projects:ProjectChangeOrdersCom.newChangeOrder')} variant="primary" onClick={() => setDialog({ key: 'new' })} />}
                </div>
            </div>

            {loading && !data ? <p className="text-[13px] text-(--cms-muted)" role="status">{tr('projects:ProjectChangeOrdersCom.loadingChangeOrders')}</p> : list.length === 0 ? (
                <EmptyPanel title={filtered ? tr('projects:ProjectChangeOrdersCom.noChangeOrdersMatchThese') : tr('projects:ProjectChangeOrdersCom.noChangeOrdersYet')}>{filtered ? tr('projects:ProjectChangeOrdersCom.clearAFilterToSee') : tr('projects:ProjectChangeOrdersCom.clientModificationsAndScopeVariations')}</EmptyPanel>
            ) : list.map((co) => {
                const open = openId === co.id;
                const st = CHANGE_ORDER_STATUS[co.status];
                return (
                    <div key={co.id} className="cms-panel overflow-hidden">
                        <button type="button" onClick={() => setOpenId(open ? null : co.id)} aria-expanded={open} className="flex w-full flex-col gap-3 p-4 text-start transition-colors hover:bg-(--cms-subtle) md:flex-row md:items-start md:justify-between">
                            <div className="flex min-w-0 gap-4">
                                <span className="mt-0.5 shrink-0 text-[13px] font-bold text-(--cms-warning)">{co.ref}</span>
                                <div className="min-w-0">
                                    <h4 className="break-words text-[15px] font-bold text-(--cms-ink)">{co.title}</h4>
                                    <p className="mt-1 text-xs font-medium text-(--cms-muted)">{co.category}{co.phase_name ? ` · ${co.phase_name}` : ''} · {tr('projects:msg.createdBy', { name: co.created_by_name ?? '—', date: formatDate(co.created_at) })}</p>
                                </div>
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-3 md:justify-end">
                                <div className="text-end">
                                    <p className="text-[15px] font-bold tabular-nums text-(--cms-ink)">{signed(co.display_amount)}</p>
                                    <p className="mt-0.5 text-xs text-(--cms-muted)">⏱ {days(co.status === 'approved' ? co.approved_time_impact : co.current_time_impact)}</p>
                                </div>
                                <Badge tone={st.tone}>{tv(st.label)}</Badge>
                                <span className="flex items-center gap-1 text-xs font-medium text-(--cms-muted)"><FiPaperclip size={10} /> {co.attachment_count}</span>
                                {open ? <FiChevronUp size={16} className="text-(--cms-muted)" /> : <FiChevronDown size={16} className="text-(--cms-muted)" />}
                            </div>
                        </button>
                        {open && <Details projectId={project.id} co={co} caps={caps} act={(key, d) => (busy ? undefined : act(key, d))} />}
                    </div>
                );
            })}

            {dialog?.key === 'new' && <ChangeOrderFormDialog projectId={project.id} phases={phases} editing={null} notify={notify} onClose={() => setDialog(null)} onSaved={saved} />}
            {dialog?.key === 'edit' && <ChangeOrderFormDialog projectId={project.id} phases={phases} editing={dialog.co} notify={notify} onClose={() => setDialog(null)} onSaved={saved} />}
            {dialog?.key === 'approve' && <ApproveDialog projectId={project.id} co={dialog.co} summary={s} notify={notify} onClose={() => setDialog(null)} onSaved={saved} />}
            {dialog?.key === 'reject' && <NoteDialog projectId={project.id} co={dialog.co} mode="reject" notify={notify} onClose={() => setDialog(null)} onSaved={saved} />}
            {dialog?.key === 'revision' && <NoteDialog projectId={project.id} co={dialog.co} mode="revision" notify={notify} onClose={() => setDialog(null)} onSaved={saved} />}
            {dialog?.key === 'revise' && <ReviseDialog projectId={project.id} co={dialog.co} notify={notify} onClose={() => setDialog(null)} onSaved={saved} />}
            {dialog?.key === 'pay' && <PaymentDialog projectId={project.id} co={dialog.co} notify={notify} onClose={() => setDialog(null)} onSaved={saved} />}
        </div>
    );
};

export default ProjectChangeOrdersCom;
