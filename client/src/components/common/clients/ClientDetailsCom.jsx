import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { FiArrowLeft, FiMail, FiMessageCircle, FiPhone } from 'react-icons/fi';
import Button from '../Button';
import { useRole, useRolePath } from '../roleContext';
import { ErrorNotice, ProgressBar } from '../projects/projectUi';
import { messageOf } from '../projects/projectHooks';
import { projectStatusClass } from '../projects/projectConstants';
import { formatDate, formatINR, formatPercent } from '../projects/projectFormat';
import { ClientDocumentsTab, ClientInvoicesTab } from './ClientOverviewTabs';
import { useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { clientApi } from './clientApi';
import { clientLocation, originLabel, whatsappDigits } from './clientConstants';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';
import { activeLocale } from '../../../i18n/format';
import { tv } from '../../../i18n/values';

const Field = ({ label, children }) => {
    useLanguage();
    return (
    <div className="flex min-w-0 flex-col gap-0.5">
        <dt className="text-xs font-semibold text-(--cms-muted)">{tv(label)}</dt>
        <dd className="break-words text-[13px] font-medium text-(--cms-ink)">{children || <span className="text-(--cms-muted)">—</span>}</dd>
    </div>
);
};

const when = (value) => (value ? new Date(value).toLocaleDateString(activeLocale('en-IN'), { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const contactClass = 'inline-flex items-center gap-1.5 rounded-md border border-(--cms-line) px-3 py-1.5 text-xs font-semibold text-(--cms-ink-2) transition-colors hover:bg-(--cms-hover) hover:text-(--cms-accent-text)';

const ClientDetailsCom = () => {
    useLanguage();
    const { can } = usePermissions();
    const { id } = useParams();
    const navigate = useNavigate();
    const location = useLocation();
    const rolePath = useRolePath();
    const { capabilities } = useRole();
    const [data, setData] = useState(null);
    const [error, setError] = useState('');
    const [tick, setTick] = useState(0);
    const [tab, setTab] = useState('projects');
    const { toast, notify } = useLeadToast();
    const notice = location.state?.notice;
    const duplicates = location.state?.duplicates ?? [];

    useEffect(() => {
        const controller = new AbortController();
        clientApi.get(id, controller.signal).then(
            (result) => { setData(result); setError(''); },
            (err) => { if (err.name === 'AbortError') return; setError(messageOf(err)); },
        );
        return () => controller.abort();
    }, [id, tick]);

    const back = (
        <button type="button" onClick={() => navigate(rolePath('/clients'))} className="mb-2 flex w-max items-center gap-2 text-xs font-semibold text-(--cms-muted) transition-colors hover:text-(--cms-accent-text)">
            <FiArrowLeft size={12} className="rtl:-scale-x-100" /> {tr('clients:ClientDetailsCom.backToClients')}
        </button>
    );
    if (error) return <div className="cms-page flex w-full flex-col">{back}<ErrorNotice message={error} onRetry={() => setTick((t) => t + 1)} /></div>;
    if (!data) return <div className="cms-page flex w-full flex-col">{back}<p className="text-[13px] font-medium text-(--cms-muted)" role="status">{tr('clients:ClientDetailsCom.loadingClient')}</p></div>;

    const { client: c, projects } = data;
    const wa = whatsappDigits(c.phone);
    const address = [c.address, c.city, c.state, c.postal_code].filter(Boolean).join(', ');

    return (
        <div className="cms-page flex w-full flex-col">
            <div className="cms-feature-header flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    {back}
                    <h1 className="break-words text-(--cms-ink)">{c.name}</h1>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs font-medium text-(--cms-muted)">
                        {c.company && <span>{c.company}</span>}
                        <span className="cms-badge" data-tone={c.status === 'Active' ? 'success' : 'neutral'}>{tv(c.status)}</span>
                    </p>
                </div>
                {capabilities.addClient && data.can_edit && can('clients.edit') && <Button text={tr('clients:ClientDetailsCom.editClient')} variant="secondary" icon="FiEdit2" onClick={() => navigate(rolePath(`/clients/${c.id}/edit`))} />}
            </div>

            {notice && <p role="status" className="cms-panel p-3 text-[13px] font-semibold text-(--cms-success)">{notice}.</p>}
            {duplicates.length > 0 && (
                <div role="alert" className="cms-panel p-3 text-[13px] font-medium text-(--cms-warning)">
                    {tr('clients:msg.possibleDuplicate', { names: duplicates.map((d) => d.name).join(', ') })}
                    {duplicates.map((d) => <button key={d.id} type="button" className="ms-2 font-semibold underline" onClick={() => navigate(rolePath(`/clients/${d.id}`))}>{tr('clients:ClientDetailsCom.view', { name: d.name })}</button>)}
                </div>
            )}

            {data.billing && (
                <section className="cms-panel p-4" aria-labelledby="client-billing">
                    <h2 id="client-billing" className="mb-1 text-sm font-bold text-(--cms-ink)">{tr('clients:ClientDetailsCom.billingSummary')}</h2>
                    <p className="mb-3 text-xs text-(--cms-muted)">{tr('clients:ClientDetailsCom.contractValuesComeFromProject')}</p>
                    <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                        <Field label={tr('common:shared.originalContract')}>{formatINR(data.billing.original_contract)}</Field>
                        <Field label={tr('clients:ClientDetailsCom.approvedVariations')}>{formatINR(data.billing.approved_variations)}</Field>
                        <Field label={tr('clients:ClientDetailsCom.revisedContract')}>{formatINR(data.billing.revised_contract)}</Field>
                        <Field label={tr('clients:ClientDetailsCom.totalInvoiced')}>{formatINR(data.billing.invoiced)}</Field>
                        <Field label={tr('clients:ClientDetailsCom.receivedAgainstInvoices')}>{formatINR(data.billing.invoice_received)}</Field>
                        <Field label={tr('clients:ClientDetailsCom.totalReceivedAllReceipts')}>{formatINR(data.billing.total_received)}</Field>
                        <Field label={tr('clients:ClientDetailsCom.outstandingOnInvoices')}>{formatINR(data.billing.outstanding)}</Field>
                        <Field label={tr('clients:ClientDetailsCom.activeProjects')}>{data.billing.active_project_count}</Field>
                    </dl>
                </section>
            )}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <section className="cms-panel p-4 lg:col-span-2" aria-labelledby="client-info">
                    <h2 id="client-info" className="mb-3 text-sm font-bold text-(--cms-ink)">{tr('clients:ClientDetailsCom.clientInformation')}</h2>
                    <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Field label={tr('common:shared.phone')}>{c.phone}</Field>
                        <Field label={tr('clients:ClientDetailsCom.alternativePhone')}>{c.alternate_phone}</Field>
                        <Field label={tr('common:shared.email')}>{c.email}</Field>
                        <Field label={tr('clients:ClientDetailsCom.clientType')}>{c.client_type}</Field>
                        <Field label={tr('common:shared.address')}>{address || clientLocation(c)}</Field>
                        <Field label={tr('common:shared.source')}>{originLabel(c.origin)}</Field>
                        <Field label={tr('common:shared.created')}>{when(c.created_at)}{c.created_by_name ? ` by ${c.created_by_name}` : ''}</Field>
                        <Field label={tr('clients:ClientDetailsCom.lastUpdated')}>{when(c.updated_at)}</Field>
                        {c.notes && <div className="sm:col-span-2"><Field label={tr('common:shared.notes')}><span className="whitespace-pre-wrap">{c.notes}</span></Field></div>}
                    </dl>
                    <div className="mt-4 flex flex-wrap gap-2 border-t border-(--cms-line) pt-4">
                        {c.phone && <a className={contactClass} href={`tel:${c.phone.replace(/[^+\d]/g, '')}`}><FiPhone size={13} /> {tr('common:shared.call')}</a>}
                        {wa && <a className={contactClass} href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer"><FiMessageCircle size={13} /> {tr('common:shared.whatsapp')}</a>}
                        {c.email && <a className={contactClass} href={`mailto:${c.email}`}><FiMail size={13} /> {tr('common:shared.email')}</a>}
                        {!c.phone && !c.email && <span className="text-xs font-medium text-(--cms-muted)">{tr('clients:ClientDetailsCom.noContactDetailsOnFile')}</span>}
                    </div>
                </section>

                <section className="cms-panel p-4" aria-labelledby="client-lead">
                    <h2 id="client-lead" className="mb-3 text-sm font-bold text-(--cms-ink)">{tr('clients:ClientDetailsCom.originalLead')}</h2>
                    {c.origin === 'lead_conversion' && c.lead_id ? (
                        <dl className="flex flex-col gap-3">
                            <Field label={tr('clients:ClientDetailsCom.lead')}>{c.lead_name}</Field>
                            <Field label={tr('clients:ClientDetailsCom.originalSource')}>{c.lead_source}</Field>
                            <Field label={tr('clients:ClientDetailsCom.convertedOn')}>{when(c.lead_converted_at)}</Field>
                            <Field label={tr('clients:ClientDetailsCom.leadId')}>#{c.lead_id}</Field>
                            <div><Button text={tr('clients:ClientDetailsCom.viewLead')} variant="secondary" onClick={() => navigate(rolePath(`/leads/${c.lead_id}`))} /></div>
                        </dl>
                    ) : (
                        <p className="text-[13px] font-medium text-(--cms-muted)">{c.origin === 'direct' ? tr('clients:ClientDetailsCom.thisClientWasAddedDirectly') : tr('clients:ClientDetailsCom.theOriginOfThisClient')}</p>
                    )}
                </section>
            </div>

            <LeadToast toast={toast} />
            <section className="cms-panel overflow-hidden" aria-label={tr('clients:ClientDetailsCom.clientRecords')}>
                <div className="custom-scrollbar flex overflow-x-auto border-b border-(--cms-line)" role="tablist">
                    {[['projects', `Projects (${projects.length})`], ['invoices', 'Invoices'], ['documents', 'Documents']].map(([key, label]) => (
                        <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`cms-tab shrink-0 border-b-2 px-5 py-3.5 text-xs font-semibold transition-colors ${tab === key ? 'border-primary text-(--cms-ink) dark:border-(--cms-accent)' : 'border-transparent text-(--cms-muted) hover:text-(--cms-ink)'}`}>{tv(label)}</button>
                    ))}
                </div>
                {tab === 'invoices' && <ClientInvoicesTab clientId={c.id} />}
                {tab === 'documents' && <ClientDocumentsTab clientId={c.id} notify={notify} />}
                {tab === 'projects' && (projects.length === 0 ? (
                    <p className="p-6 text-center text-[13px] font-medium text-(--cms-muted)">{tr('clients:ClientDetailsCom.noProjectsForThisClient')}</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="cms-table-cards w-full min-w-[820px] text-start text-sm">
                            <thead>
                                <tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">
                                    <th className="px-4 py-3">{tr('common:shared.project')}</th><th className="px-4 py-3">{tr('common:shared.location')}</th><th className="px-4 py-3">{tr('clients:ClientDetailsCom.siteEngineer')}</th>
                                    <th className="px-4 py-3">{tr('clients:ClientDetailsCom.planned')}</th><th className="px-4 py-3">{tr('clients:ClientDetailsCom.completion')}</th><th className="px-4 py-3">{tr('common:shared.budget')}</th><th className="px-4 py-3 text-center">{tr('common:shared.status')}</th><th className="relative px-4 py-3"><span className="sr-only">{tr('common:shared.actions')}</span></th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-(--cms-line)">
                                {projects.map((p) => (
                                    <tr key={p.id} className="hover:bg-(--cms-subtle)">
                                        <td data-label={tr('common:more.tf6f4da8d')} className="px-4 py-3"><button type="button" onClick={() => navigate(rolePath(`/projects/${p.id}`))} className="text-start font-bold text-(--cms-ink) hover:text-(--cms-accent-text)">{p.name}</button></td>
                                        <td data-label={tr('common:more.td219c681')} className="px-4 py-3 text-[13px] font-medium text-(--cms-ink-2)">{p.location || '—'}</td>
                                        <td data-label={tr('common:more.tc0255a86')} className="px-4 py-3 text-[13px] font-medium text-(--cms-ink-2)">{p.site_engineer_name || tr('common:shared.unassigned')}</td>
                                        <td data-label={tr('common:more.t9cbe42aa')} className="px-4 py-3 text-[13px] font-medium text-(--cms-ink-2)">{p.planned_start ? `${formatDate(p.planned_start)} → ${p.planned_end ? formatDate(p.planned_end) : '—'}` : '—'}</td>
                                        <td data-label={tr('common:more.t2ff25568')} className="px-4 py-3"><div className="flex min-w-24 items-center gap-2"><ProgressBar value={p.overall_progress} /><span className="text-xs font-semibold tabular-nums text-(--cms-ink-2)">{formatPercent(p.overall_progress)}</span></div></td>
                                        <td data-label={tr('common:more.t7aeba4cd')} className="px-4 py-3 text-[13px] font-medium tabular-nums text-(--cms-ink-2)">{p.budget === null || p.budget === undefined ? '—' : formatINR(p.budget)}</td>
                                        <td data-label={tr('common:more.tbae7d5be')} className="px-4 py-3 text-center"><span className={projectStatusClass(p.status)}>{tv(p.status)}</span></td>
                                        <td data-label={tr('common:more.tc3cd636a')} className="px-4 py-3 text-end"><Button text={tr('clients:ClientDetailsCom.viewProject')} variant="secondary" onClick={() => navigate(rolePath(`/projects/${p.id}`))} /></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ))}
            </section>
        </div>
    );
};

export default ClientDetailsCom;
