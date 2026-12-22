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

const Field = ({ label, children }) => (
    <div className="flex min-w-0 flex-col gap-0.5">
        <dt className="text-xs font-semibold text-(--cms-muted)">{label}</dt>
        <dd className="break-words text-[13px] font-medium text-(--cms-ink)">{children || <span className="text-(--cms-muted)">—</span>}</dd>
    </div>
);

const when = (value) => (value ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const contactClass = 'inline-flex items-center gap-1.5 rounded-md border border-(--cms-line) px-3 py-1.5 text-xs font-semibold text-(--cms-ink-2) transition-colors hover:bg-(--cms-hover) hover:text-(--cms-accent-text)';

const ClientDetailsCom = () => {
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
            <FiArrowLeft size={12} /> Back to clients
        </button>
    );
    if (error) return <div className="cms-page flex w-full flex-col">{back}<ErrorNotice message={error} onRetry={() => setTick((t) => t + 1)} /></div>;
    if (!data) return <div className="cms-page flex w-full flex-col">{back}<p className="text-[13px] font-medium text-(--cms-muted)" role="status">Loading client…</p></div>;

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
                        <span className="cms-badge" data-tone={c.status === 'Active' ? 'success' : 'neutral'}>{c.status}</span>
                    </p>
                </div>
                {capabilities.addClient && data.can_edit && can('clients.edit') && <Button text="Edit client" variant="secondary" icon="FiEdit2" onClick={() => navigate(rolePath(`/clients/${c.id}/edit`))} />}
            </div>

            {notice && <p role="status" className="cms-panel p-3 text-[13px] font-semibold text-(--cms-success)">{notice}.</p>}
            {duplicates.length > 0 && (
                <div role="alert" className="cms-panel p-3 text-[13px] font-medium text-(--cms-warning)">
                    Possible duplicate: another client shares this phone number or email ({duplicates.map((d) => d.name).join(', ')}). Both records were kept.
                    {duplicates.map((d) => <button key={d.id} type="button" className="ms-2 font-semibold underline" onClick={() => navigate(rolePath(`/clients/${d.id}`))}>View {d.name}</button>)}
                </div>
            )}

            {data.billing && (
                <section className="cms-panel p-4" aria-labelledby="client-billing">
                    <h2 id="client-billing" className="mb-1 text-sm font-bold text-(--cms-ink)">Billing summary</h2>
                    <p className="mb-3 text-xs text-(--cms-muted)">Contract values come from project budgets and approved change orders. Invoiced counts issued invoices only (no drafts or cancelled).</p>
                    <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                        <Field label="Original contract">{formatINR(data.billing.original_contract)}</Field>
                        <Field label="Approved variations">{formatINR(data.billing.approved_variations)}</Field>
                        <Field label="Revised contract">{formatINR(data.billing.revised_contract)}</Field>
                        <Field label="Total invoiced">{formatINR(data.billing.invoiced)}</Field>
                        <Field label="Received against invoices">{formatINR(data.billing.invoice_received)}</Field>
                        <Field label="Total received (all receipts)">{formatINR(data.billing.total_received)}</Field>
                        <Field label="Outstanding on invoices">{formatINR(data.billing.outstanding)}</Field>
                        <Field label="Active projects">{data.billing.active_project_count}</Field>
                    </dl>
                </section>
            )}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <section className="cms-panel p-4 lg:col-span-2" aria-labelledby="client-info">
                    <h2 id="client-info" className="mb-3 text-sm font-bold text-(--cms-ink)">Client information</h2>
                    <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Field label="Phone">{c.phone}</Field>
                        <Field label="Alternative phone">{c.alternate_phone}</Field>
                        <Field label="Email">{c.email}</Field>
                        <Field label="Client type">{c.client_type}</Field>
                        <Field label="Address">{address || clientLocation(c)}</Field>
                        <Field label="Source">{originLabel(c.origin)}</Field>
                        <Field label="Created">{when(c.created_at)}{c.created_by_name ? ` by ${c.created_by_name}` : ''}</Field>
                        <Field label="Last updated">{when(c.updated_at)}</Field>
                        {c.notes && <div className="sm:col-span-2"><Field label="Notes"><span className="whitespace-pre-wrap">{c.notes}</span></Field></div>}
                    </dl>
                    <div className="mt-4 flex flex-wrap gap-2 border-t border-(--cms-line) pt-4">
                        {c.phone && <a className={contactClass} href={`tel:${c.phone.replace(/[^+\d]/g, '')}`}><FiPhone size={13} /> Call</a>}
                        {wa && <a className={contactClass} href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer"><FiMessageCircle size={13} /> WhatsApp</a>}
                        {c.email && <a className={contactClass} href={`mailto:${c.email}`}><FiMail size={13} /> Email</a>}
                        {!c.phone && !c.email && <span className="text-xs font-medium text-(--cms-muted)">No contact details on file.</span>}
                    </div>
                </section>

                <section className="cms-panel p-4" aria-labelledby="client-lead">
                    <h2 id="client-lead" className="mb-3 text-sm font-bold text-(--cms-ink)">Original lead</h2>
                    {c.origin === 'lead_conversion' && c.lead_id ? (
                        <dl className="flex flex-col gap-3">
                            <Field label="Lead">{c.lead_name}</Field>
                            <Field label="Original source">{c.lead_source}</Field>
                            <Field label="Converted on">{when(c.lead_converted_at)}</Field>
                            <Field label="Lead ID">#{c.lead_id}</Field>
                            <div><Button text="View lead" variant="secondary" onClick={() => navigate(rolePath(`/leads/${c.lead_id}`))} /></div>
                        </dl>
                    ) : (
                        <p className="text-[13px] font-medium text-(--cms-muted)">{c.origin === 'direct' ? 'This client was added directly and has no originating lead.' : 'The origin of this client was not recorded.'}</p>
                    )}
                </section>
            </div>

            <LeadToast toast={toast} />
            <section className="cms-panel overflow-hidden" aria-label="Client records">
                <div className="custom-scrollbar flex overflow-x-auto border-b border-(--cms-line)" role="tablist">
                    {[['projects', `Projects (${projects.length})`], ['invoices', 'Invoices'], ['documents', 'Documents']].map(([key, label]) => (
                        <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`cms-tab shrink-0 border-b-2 px-5 py-3.5 text-xs font-semibold transition-colors ${tab === key ? 'border-primary text-(--cms-ink) dark:border-(--cms-accent)' : 'border-transparent text-(--cms-muted) hover:text-(--cms-ink)'}`}>{label}</button>
                    ))}
                </div>
                {tab === 'invoices' && <ClientInvoicesTab clientId={c.id} />}
                {tab === 'documents' && <ClientDocumentsTab clientId={c.id} notify={notify} />}
                {tab === 'projects' && (projects.length === 0 ? (
                    <p className="p-6 text-center text-[13px] font-medium text-(--cms-muted)">No projects for this client yet.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="cms-table-cards w-full min-w-[820px] text-left text-sm">
                            <thead>
                                <tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">
                                    <th className="px-4 py-3">Project</th><th className="px-4 py-3">Location</th><th className="px-4 py-3">Site engineer</th>
                                    <th className="px-4 py-3">Planned</th><th className="px-4 py-3">Completion</th><th className="px-4 py-3">Budget</th><th className="px-4 py-3 text-center">Status</th><th className="relative px-4 py-3"><span className="sr-only">Actions</span></th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-(--cms-line)">
                                {projects.map((p) => (
                                    <tr key={p.id} className="hover:bg-(--cms-subtle)">
                                        <td data-label="Project" className="px-4 py-3"><button type="button" onClick={() => navigate(rolePath(`/projects/${p.id}`))} className="text-left font-bold text-(--cms-ink) hover:text-(--cms-accent-text)">{p.name}</button></td>
                                        <td data-label="Location" className="px-4 py-3 text-[13px] font-medium text-(--cms-ink-2)">{p.location || '—'}</td>
                                        <td data-label="Site engineer" className="px-4 py-3 text-[13px] font-medium text-(--cms-ink-2)">{p.site_engineer_name || 'Unassigned'}</td>
                                        <td data-label="Planned" className="px-4 py-3 text-[13px] font-medium text-(--cms-ink-2)">{p.planned_start ? `${formatDate(p.planned_start)} → ${p.planned_end ? formatDate(p.planned_end) : '—'}` : '—'}</td>
                                        <td data-label="Completion" className="px-4 py-3"><div className="flex min-w-24 items-center gap-2"><ProgressBar value={p.overall_progress} /><span className="text-xs font-semibold tabular-nums text-(--cms-ink-2)">{formatPercent(p.overall_progress)}</span></div></td>
                                        <td data-label="Budget" className="px-4 py-3 text-[13px] font-medium tabular-nums text-(--cms-ink-2)">{p.budget === null || p.budget === undefined ? '—' : formatINR(p.budget)}</td>
                                        <td data-label="Status" className="px-4 py-3 text-center"><span className={projectStatusClass(p.status)}>{p.status}</span></td>
                                        <td data-label="Actions" className="px-4 py-3 text-right"><Button text="View project" variant="secondary" onClick={() => navigate(rolePath(`/projects/${p.id}`))} /></td>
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
