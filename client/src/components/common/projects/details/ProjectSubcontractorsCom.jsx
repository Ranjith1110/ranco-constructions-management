import { useState } from 'react';
import { FiFileText, FiPlus } from 'react-icons/fi';
import Button from '../../Button';
import { useDebounced } from '../../leads/leadHooks';
import { INSURANCE_STATUS, PAYMENT_STATUS, SUBCONTRACT_NEXT, SUBCONTRACT_STATUS } from '../projectConstants';
import { formatDate, formatDateTime, formatINR } from '../projectFormat';
import { projectApi } from '../projectApi';
import { openBlob } from '../projectDownload';
import { messageOf, useResource } from '../projectHooks';
import { Badge, ConfirmDialog, EmptyPanel, ErrorNotice, FilterSelect, StatCard } from '../projectUi';
import { SubPayDialog, SubcontractFormDialog } from './SubcontractDialogs';
import { tr, useLanguage } from '../../../../i18n';
import { tv } from '../../../../i18n/values';

const EVENT = { created: 'Created', updated: 'Edited', executed: 'Executed', status: 'Status changed', payment: 'Payment recorded' };
const describe = (h) => {
    const d = h.detail ?? {};
    if (h.event === 'status') return `${SUBCONTRACT_STATUS[d.from]?.label} → ${SUBCONTRACT_STATUS[d.to]?.label}`;
    if (h.event === 'payment') return `${formatINR(d.amount)} (${d.type}) · ${d.voucher_no}`;
    if (h.event === 'updated') return Object.entries(d).map(([k, x]) => `${k.replace(/_/g, ' ')}: ${x.from ?? '—'} → ${x.to ?? '—'}`).join('; ');
    if (h.event === 'executed') return d.insurance_expiry ? tr('projects:ProjectSubcontractorsCom.insuranceValidUntil', { insurance_expiry: d.insurance_expiry }) : '';
    return '';
};

const Details = ({ projectId, sub, version }) => {
    useLanguage();
    const { data, error, loading } = useResource((signal) => projectApi.subcontract(projectId, sub.id, signal), [projectId, sub.id, version]);
    if (error) return <p className="text-[13px] text-(--cms-danger)">{error}</p>;
    if (loading || !data) return <p className="text-[13px] text-(--cms-muted)" role="status">{tr('common:shared.loading')}</p>;
    const openDoc = async () => openBlob(await projectApi.subcontractDocument(projectId, sub.id));
    return (
        <div className="grid grid-cols-1 gap-5 border-t border-(--cms-line) p-4 lg:grid-cols-2">
            <div className="flex flex-col gap-3">
                {sub.scope ? <p className="whitespace-pre-wrap break-words text-[13px] text-(--cms-ink-2)">{sub.scope}</p> : <p className="text-[13px] text-(--cms-muted)">{tr('projects:ProjectSubcontractorsCom.noScopeDescription')}</p>}
                <p className="text-xs text-(--cms-muted)">
                    {tr('projects:ProjectSubcontractorsCom.planned')} {sub.planned_start ? formatDate(sub.planned_start) : '—'} → {sub.planned_end ? formatDate(sub.planned_end) : '—'}
                    {sub.executed_at && <><br />{tr('projects:msg.executedBy', { when: formatDateTime(sub.executed_at), name: sub.executed_by_name ?? tr('projects:msg.aUser') })}</>}
                </p>
                {sub.document && <button type="button" onClick={openDoc} className="flex w-fit items-center gap-1.5 rounded-md border border-(--cms-line) px-3 py-1.5 text-xs font-semibold text-(--cms-ink-2) hover:bg-(--cms-hover)"><FiFileText size={14} /> {sub.document.name}</button>}
                <div>
                    <h5 className="mb-2 text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectSubcontractorsCom.contractHistory')}</h5>
                    <ol className="flex flex-col gap-1.5">
                        {data.history.map((h) => (
                            <li key={h.id} className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-1.5 text-xs text-(--cms-ink-2)">
                                <span className="font-semibold">{EVENT[h.event] ?? h.event}</span> {describe(h)}<span className="block text-(--cms-muted)">{h.actor_name ?? '—'} · {formatDateTime(h.created_at)}</span>
                            </li>
                        ))}
                    </ol>
                </div>
            </div>
            <div>
                <h5 className="mb-2 text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectSubcontractorsCom.payments', { count: data.payments.length })}</h5>
                {data.payments.length === 0 ? <p className="text-xs text-(--cms-muted)">{tr('projects:ProjectSubcontractorsCom.noPaymentsRecorded')}</p> : (
                    <ul className="flex flex-col gap-1.5">
                        {data.payments.map((p) => (
                            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-(--cms-line) px-3 py-1.5 text-xs text-(--cms-ink-2)">
                                <span className="flex flex-wrap gap-x-3"><span className="font-semibold tabular-nums">{formatINR(p.amount)}</span><span className="capitalize">{tv(p.payment_type)}</span><span>{tv(p.payment_mode)}</span><span className="text-(--cms-muted)">{p.voucher_no}</span></span>
                                <span className="text-(--cms-muted)">{formatDate(p.paid_on)}{p.recorded_by_name ? ` · ${p.recorded_by_name}` : ''}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
};

const ProjectSubcontractorsCom = ({ project, phases, caps, canManage, notify }) => {
    useLanguage();
    const projectId = project.id;
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('');
    const q = useDebounced(search, 300);
    const [version, setVersion] = useState(0);
    const [open, setOpen] = useState(null);
    const [dialog, setDialog] = useState(null);
    const [actionError, setActionError] = useState('');
    const { data, error, loading, reload } = useResource((signal) => projectApi.subcontracts(projectId, { search: q, status }, signal), [projectId, q, status, version]);
    const refresh = () => { setDialog(null); setVersion((n) => n + 1); };
    const act = async (work, message) => {
        setActionError('');
        try { await work(); notify(message); setVersion((n) => n + 1); } catch (e) { setActionError(messageOf(e)); }
    };
    const summary = data?.summary;
    return (
        <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label={tr('projects:ProjectSubcontractorsCom.executedCommitments')} value={formatINR(summary?.commitments ?? 0)} note={tr('projects:msg.contracts', { count: summary?.executed_count ?? 0 })} />
                <StatCard label={tr('projects:ProjectSubcontractorsCom.totalPaid')} value={formatINR(summary?.paid ?? 0)} />
                <StatCard label={tr('common:shared.outstanding')} value={formatINR(summary?.outstanding ?? 0)} />
                <StatCard label={tr('projects:ProjectSubcontractorsCom.drafts')} value={String((summary?.total_count ?? 0) - (summary?.executed_count ?? 0))} note={tr('projects:ProjectSubcontractorsCom.notCountedAsCommitments')} />
            </div>
            <section className="flex flex-col gap-3 rounded-xl border border-(--cms-line) bg-(--cms-surface) p-4" aria-label={tr('common:shared.subcontractors')}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-sm font-semibold text-(--cms-ink)">{tr('common:shared.subcontractors')}</h3>
                    {canManage && <Button text={tr('projects:ProjectSubcontractorsCom.addSubcontractor')} variant="primary" icon={FiPlus} onClick={() => setDialog({ kind: 'form', editing: null })} />}
                </div>
                <div className="flex flex-wrap gap-3">
                    <div className="cms-field-control min-w-[12rem] flex-1">
                        <input aria-label={tr('projects:ProjectSubcontractorsCom.searchSubcontractors')} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('projects:ProjectSubcontractorsCom.searchVendorReferenceOrScope')} className="w-full bg-transparent text-[13px] text-(--cms-ink-2) outline-none" />
                    </div>
                    <FilterSelect ariaLabel={tr('common:more.tf43653d7')} value={status} onChange={setStatus} className="w-44" options={[{ value: '', label: tr('projects:ProjectSubcontractorsCom.allStatus') }, ...Object.entries(SUBCONTRACT_STATUS).map(([value, s]) => ({ value, label: s.label }))]} />
                </div>
                {actionError && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{actionError}</p>}
                {error ? <ErrorNotice message={error} onRetry={reload} /> : loading || !data ? <p className="text-[13px] text-(--cms-muted)" role="status">{tr('projects:ProjectSubcontractorsCom.loadingSubcontractors')}</p> : data.subcontracts.length === 0 ? (
                    <EmptyPanel title={q || status ? tr('projects:ProjectSubcontractorsCom.noSubcontractorsMatch') : tr('projects:ProjectSubcontractorsCom.noSubcontractorsYet')}>{q || status ? tr('projects:ProjectSubcontractorsCom.tryADifferentSearchOr') : canManage ? tr('projects:ProjectSubcontractorsCom.addASubcontractToTrack') : tr('projects:ProjectSubcontractorsCom.subcontractsForThisProjectWill')}</EmptyPanel>
                ) : (
                    <ul className="flex flex-col gap-2">
                        {data.subcontracts.map((s) => {
                            const st = SUBCONTRACT_STATUS[s.status];
                            const ps = PAYMENT_STATUS[s.payment_status];
                            const next = SUBCONTRACT_NEXT[s.status];
                            return (
                                <li key={s.id} className="rounded-lg border border-(--cms-line)">
                                    <div className="flex flex-col gap-3 p-3">
                                        <div className="flex flex-wrap items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-(--cms-ink)"><span className="break-words">{s.vendor_name}</span><Badge tone={st.tone}>{tv(st.label)}</Badge>{s.status !== 'draft' && <Badge tone={ps.tone}>{tv(ps.label)}</Badge>}</p>
                                                <p className="text-xs text-(--cms-muted)">{s.ref}{s.phase_name ? ` · ${s.phase_name}` : ''} · {s.scope ? (s.scope.length > 80 ? `${s.scope.slice(0, 80)}…` : s.scope) : tr('projects:ProjectSubcontractorsCom.noScope')}</p>
                                                {s.status === 'draft' && s.vendor_insurance_status !== 'valid' && s.vendor_insurance_status !== 'expiring' && <p className="mt-1 text-xs text-(--cms-danger)">{tr('projects:ProjectSubcontractorsCom.updateTheVendorBeforeExecuting', { label: INSURANCE_STATUS[s.vendor_insurance_status].label })}</p>}
                                            </div>
                                            <button type="button" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)} className="text-xs font-semibold text-primary hover:underline dark:text-(--cms-accent-text)">{open === s.id ? tr('common:shared.hideDetails') : tr('projects:ProjectSubcontractorsCom.viewDetailsPayments')}</button>
                                        </div>
                                        <dl className="grid grid-cols-3 gap-2 text-[12px]">
                                            <div><dt className="text-(--cms-muted)">{tr('projects:ProjectSubcontractorsCom.contractValue')}</dt><dd className="font-semibold tabular-nums">{formatINR(s.contract_value)}</dd></div>
                                            <div><dt className="text-(--cms-muted)">{tr('common:shared.paid')}</dt><dd className="font-semibold tabular-nums">{formatINR(s.paid_total)}</dd></div>
                                            <div><dt className="text-(--cms-muted)">{tr('common:shared.outstanding')}</dt><dd className="font-semibold tabular-nums">{s.status === 'draft' ? '—' : formatINR(s.due)}</dd></div>
                                        </dl>
                                        <div className="flex flex-wrap gap-2">
                                            {canManage && s.status !== 'closed' && <Button text={tr('common:shared.edit')} variant="secondary" onClick={() => setDialog({ kind: 'form', editing: s })} />}
                                            {canManage && s.status === 'draft' && <Button text={tr('projects:ProjectSubcontractorsCom.execute')} variant="primary" onClick={() => act(() => projectApi.executeSubcontract(projectId, s.id, { version: s.version }), tr('common:more.td57ad7ad'))} />}
                                            {canManage && next && <Button text={tr('projects:ProjectSubcontractorsCom.mark', { label: SUBCONTRACT_STATUS[next].label })} variant="secondary" onClick={() => (next === 'closed' ? setDialog({ kind: 'close', sub: s }) : act(() => projectApi.subcontractStatus(projectId, s.id, { status: next, version: s.version }), `Marked ${SUBCONTRACT_STATUS[next].label}`))} />}
                                            {caps.can_pay && ['executed', 'in_progress', 'completed'].includes(s.status) && s.due > 0 && <Button text={tr('common:shared.recordPayment')} variant="primary" onClick={() => setDialog({ kind: 'pay', sub: s })} />}
                                        </div>
                                    </div>
                                    {open === s.id && <Details projectId={projectId} sub={s} version={version} />}
                                </li>
                            );
                        })}
                    </ul>
                )}
            </section>
            {dialog?.kind === 'form' && <SubcontractFormDialog projectId={projectId} phases={phases} editing={dialog.editing} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
            {dialog?.kind === 'pay' && <SubPayDialog projectId={projectId} sub={dialog.sub} onClose={() => setDialog(null)} onSaved={refresh} notify={notify} />}
            {dialog?.kind === 'close' && (
                <ConfirmDialog id="sub-close-title" title={tr('projects:ProjectSubcontractorsCom.closeContract')} confirmText={tr('common:more.t988fe9aa')} onCancel={() => setDialog(null)} onConfirm={async () => { setDialog(null); await act(() => projectApi.subcontractStatus(projectId, dialog.sub.id, { status: 'closed', version: dialog.sub.version }), tr('common:more.tf02760cd')); }}>
                    {tr('projects:ProjectSubcontractorsCom.closingIsFinalItCan', { ref: dialog.sub.ref })}
                </ConfirmDialog>
            )}
        </div>
    );
};

export default ProjectSubcontractorsCom;
