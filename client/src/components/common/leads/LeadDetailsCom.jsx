import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { FiAlignLeft, FiArrowLeft, FiBriefcase, FiDollarSign, FiMail, FiMapPin, FiPhone, FiUser } from 'react-icons/fi';

import Button from '../Button';
import { PersonaInline } from '../RolePersona';
import { useRolePath } from '../roleContext';
import LeadActivityForm from './LeadActivityForm';
import { DeleteDialog } from './LeadDialogs';
import LeadFollowUp from './LeadFollowUp';
import LeadStageBar from './LeadStageBar';
import LeadTimeline from './LeadTimeline';
import LeadToast from './LeadToast';
import { leadApi } from './leadApi';
import { isClosedStage, stageById, stageLabel } from './leadConstants';
import { formatDateTime, formatINR, mailHref, telHref, whatsAppHref } from './leadFormat';
import { useLeadToast } from './leadHooks';
import { useLeadStageFlow } from './useLeadStageFlow';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const STAGE_BADGE = {
    won: 'bg-(--cms-success-bg) text-(--cms-success)',
    lost: 'bg-(--cms-danger-bg) text-(--cms-danger)',
};

// Newest page from the server plus any older entries already loaded (entries are never regenerated or reordered locally).
const mergeTimeline = (fresh, previous) => {
    const oldest = fresh.length ? fresh[fresh.length - 1].id : 0;
    return [...fresh, ...previous.filter((entry) => entry.id < oldest)];
};

const InfoRow = ({ icon: Icon, label, children }) => {
    useLanguage();
    return (
    <div className="flex items-start gap-3 border-b border-(--cms-line) pb-3 text-sm last:border-0 last:pb-0">
        <Icon className="mt-0.5 shrink-0 text-(--cms-muted)" />
        <div className="min-w-0">
            <p className="text-xs font-semibold text-(--cms-muted)">{tv(label)}</p>
            <div className="mt-0.5 break-words font-medium text-(--cms-ink)">{children}</div>
        </div>
    </div>
);
};

const ContactButton = ({ href, text, external }) => {
    useLanguage();
    return (href
    ? <a href={href} className="cms-button" data-variant="secondary" {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{tv(text)}</a>
    : <Button text={text} variant="secondary" disabled />);
};

const LeadDetailsCom = () => {
    useLanguage();
    const { id } = useParams();
    const navigate = useNavigate();
    const location = useLocation();
    const rolePath = useRolePath();
    const { toast, notify } = useLeadToast();

    const [lead, setLead] = useState(null);
    const [events, setEvents] = useState([]);
    const [cursor, setCursor] = useState(null);
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState(null);
    const [tick, setTick] = useState(0);
    const [saving, setSaving] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const { can } = usePermissions();
    const [deleteBusy, setDeleteBusy] = useState(false);
    const [deleteError, setDeleteError] = useState('');
    const duplicates = location.state?.duplicates ?? [];
    const incomingNotice = location.state?.notice;

    const reload = useCallback(() => setTick((value) => value + 1), []);

    useEffect(() => {
        if (incomingNotice) notify(incomingNotice);
    }, [incomingNotice, notify]);

    useEffect(() => {
        const controller = new AbortController();
        (async () => {
            try {
                const data = await leadApi.get(id, controller.signal);
                setLead(data.lead);
                setEvents((previous) => mergeTimeline(data.activities, previous));
                setCursor((previous) => (previous === null || tick === 0 ? data.next_cursor : previous));
                setError(null);
            } catch (failure) {
                if (failure.name !== 'AbortError') setError(failure);
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        })();
        return () => controller.abort();
    }, [id, tick]);

    const flow = useLeadStageFlow({ notify, onUpdated: (updated) => { setLead(updated); reload(); } });

    const loadMore = async () => {
        if (loadingMore || !cursor) return;
        setLoadingMore(true);
        try {
            const page = await leadApi.activities(id, { before: cursor });
            setEvents((previous) => [...previous, ...page.activities.filter((entry) => !previous.some((known) => known.id === entry.id))]);
            setCursor(page.next_cursor);
        } catch (failure) {
            notify(failure.message, 'error');
        } finally {
            setLoadingMore(false);
        }
    };

    // Follow-up and activity saves return the updated lead; the timeline is refetched so the new entries appear.
    const saveFollowUp = async (instant) => {
        setSaving(true);
        try {
            const result = await leadApi.setFollowUp(id, instant);
            setLead(result.lead);
            reload();
            if (result.changed) notify(tr('leads:LeadDetailsCom.followUpSaved'));
        } finally {
            setSaving(false);
        }
    };
    const clearFollowUp = async () => {
        setSaving(true);
        try {
            const result = await leadApi.clearFollowUp(id);
            setLead(result.lead);
            reload();
            notify(tr('leads:LeadDetailsCom.followUpCleared'));
        } finally {
            setSaving(false);
        }
    };
    const logActivity = async (body) => {
        const result = await leadApi.logActivity(id, body);
        setLead(result.lead);
        reload();
        notify(tr('leads:LeadDetailsCom.activityLogged'));
    };

    const confirmDelete = async () => {
        setDeleteBusy(true);
        setDeleteError('');
        try {
            await leadApi.remove(id);
            navigate(rolePath('/leads'), { replace: true, state: { notice: `${lead.name} deleted.` } });
        } catch (failure) {
            setDeleteError(failure.message);
            setDeleteBusy(false);
        }
    };

    if (loading) return <div className="cms-page flex w-full flex-col"><p className="py-12 text-center text-[13px] text-(--cms-muted)">{tr('leads:LeadDetailsCom.loadingLead')}</p></div>;

    if (error && !lead) {
        return (
            <div className="cms-page flex w-full flex-col">
                <div className="cms-panel flex flex-col items-center gap-3 py-10 text-center" role="alert">
                    <p className="text-[13px] font-medium text-(--cms-danger)">{error.status === 404 ? tr('leads:LeadDetailsCom.leadNotFoundItMay') : error.message}</p>
                    <div className="flex gap-3">
                        {error.status !== 404 && <Button text={tr('common:shared.tryAgain')} variant="secondary" onClick={() => { setLoading(true); setError(null); reload(); }} />}
                        <Button text={tr('leads:LeadDetailsCom.backToLeads')} variant="primary" onClick={() => navigate(rolePath('/leads'))} />
                    </div>
                </div>
            </div>
        );
    }

    const closed = isClosedStage(lead.stage);
    const stage = stageById(lead.stage);

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />

            {/* 1. HEADER & BADGES */}
            <div className="cms-feature-header flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
                <div className="min-w-0">
                    <button
                        onClick={() => navigate(rolePath('/leads'))}
                        className="mb-4 flex w-max items-center gap-2 text-xs font-semibold text-(--cms-muted) hover:text-(--cms-accent-text) transition-colors"
                    >
                        <FiArrowLeft size={12} className="rtl:-scale-x-100" /> {tr('common:shared.leads')}
                    </button>

                    <div className="mb-3 flex flex-wrap items-center gap-2">
                        <span className={`rounded-md px-2.5 py-1 text-xs font-semibold ${STAGE_BADGE[lead.stage] ?? 'bg-(--cms-info-bg) text-(--cms-info)'}`}>{lead.stage === 'won' ? tr('leads:LeadDetailsCom.won') : stage ? stageLabel(lead.stage) : lead.stage}</span>
                        <span className="rounded-md border border-amber-200/50 bg-(--cms-warning-bg) px-2.5 py-1 text-xs font-semibold text-(--cms-warning) dark:border-amber-500/20">{tr('leads:LeadDetailsCom.priority', { priority: lead.priority })}</span>
                        <span className="rounded-md bg-(--cms-hover) px-2.5 py-1 text-xs font-semibold text-(--cms-ink-2)">{tv(lead.source)}</span>
                    </div>

                    <h1 className="break-words text-(--cms-ink)">{lead.name}</h1>
                    <p className="mt-1 text-[13px] font-medium text-(--cms-muted)">{lead.company ?? tr('leads:LeadDetailsCom.noCompany')}<PersonaInline /></p>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-3 xl:mt-0">
                    <ContactButton href={telHref(lead.phone)} text={tr('common:shared.call')} />
                    <ContactButton href={whatsAppHref(lead.phone)} text={tr('common:shared.whatsapp')} external />
                    <ContactButton href={mailHref(lead.email)} text={tr('common:shared.email')} />
                    {can('leads.edit') && <Button text={tr('common:shared.edit')} variant="secondary" onClick={() => navigate(rolePath(`/leads/${lead.id}/edit`))} />}
                    {can('leads.delete') && <Button text={tr('common:shared.delete')} variant="danger" onClick={() => { setDeleteError(''); setDeleting(true); }} />}
                </div>
            </div>

            {duplicates.length > 0 && (
                <div role="status" className="rounded-lg border border-(--cms-line) bg-(--cms-warning-bg) px-4 py-3 text-[13px] font-medium text-(--cms-warning)">
                    {tr('leads:LeadDetailsCom.possibleDuplicateAnotherLeadUses', { value: duplicates.map((d) => `${d.name} (#${d.id})`).join(', ') })}
                </div>
            )}

            {/* 2. PIPELINE STAGE BAR */}
            <LeadStageBar stage={lead.stage} disabled={flow.busyId !== null || !can('leads.edit')} onSelect={(target) => flow.requestStage(lead, target)} />

            {/* 3. MAIN GRID CONTENT */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)]">

                {/* LEFT COLUMN */}
                <div className="flex min-w-0 flex-col gap-4">
                    <div className="cms-panel flex flex-col gap-3 p-4">
                        <InfoRow icon={FiPhone} label={tr('common:shared.phone')}>{lead.phone ?? '—'}</InfoRow>
                        <InfoRow icon={FiMail} label={tr('common:shared.email')}>{lead.email ?? '—'}</InfoRow>
                        <InfoRow icon={FiMapPin} label={tr('common:shared.location')}>{lead.location ?? '—'}</InfoRow>
                        <InfoRow icon={FiBriefcase} label={tr('common:shared.projectType')}>{lead.project_type ?? '—'}</InfoRow>
                        <InfoRow icon={FiDollarSign} label={tr('common:shared.budget')}><span className="font-bold tracking-tight">{formatINR(lead.budget)}</span></InfoRow>
                        <InfoRow icon={FiUser} label={tr('leads:LeadDetailsCom.owner')}>{lead.owner_name ? <>{lead.owner_name}{lead.owner_deleted && <span className="ms-1.5 text-xs font-medium text-(--cms-muted)">{tr('leads:LeadDetailsCom.deletedUser')}</span>}</> : <span className="text-(--cms-muted)">{tr('common:shared.unassigned')}</span>}</InfoRow>
                        <InfoRow icon={FiAlignLeft} label={tr('leads:LeadDetailsCom.requirement')}><span className="whitespace-pre-wrap">{lead.requirement ?? '—'}</span></InfoRow>
                        {lead.converted_client_id && <InfoRow icon={FiBriefcase} label={tr('leads:LeadDetailsCom.clientRecord')}>{lead.converted_client_name} <span className="text-xs text-(--cms-muted)">(#{lead.converted_client_id})</span></InfoRow>}
                        {lead.stage === 'lost' && <InfoRow icon={FiAlignLeft} label={tr('leads:LeadDetailsCom.lossReason')}>{lead.lost_reason ?? '—'}</InfoRow>}
                    </div>

                    {can('leads.edit') && <LeadFollowUp lead={lead} disabled={saving} onSet={saveFollowUp} onClear={clearFollowUp} />}

                    <p className="px-1 text-xs font-medium text-(--cms-muted)">
                        {lead.created_by_name ? tr('leads:msg.addedBy', { when: formatDateTime(lead.created_at), name: lead.created_by_name }) : tr('leads:msg.added', { when: formatDateTime(lead.created_at) })}
                        <br />{tr('leads:LeadDetailsCom.updated', { updated_at: formatDateTime(lead.updated_at) })}
                        <br />{lead.last_contacted_at ? tr('leads:LeadDetailsCom.lastContacted', { last_contacted_at: formatDateTime(lead.last_contacted_at) }) : tr('leads:LeadDetailsCom.notContactedYet')}
                    </p>
                </div>

                {/* RIGHT COLUMN */}
                <div className="flex min-w-0 flex-col gap-4">
                    {can('leads.edit') && <LeadActivityForm onSubmit={logActivity} canSchedule={!closed} />}
                    <LeadTimeline events={events} loading={false} hasMore={Boolean(cursor)} onLoadMore={loadMore} loadingMore={loadingMore} />
                </div>
            </div>

            {flow.dialog}
            {deleting && <DeleteDialog lead={lead} busy={deleteBusy} error={deleteError} onConfirm={confirmDelete} onCancel={() => !deleteBusy && setDeleting(false)} />}
        </div>
    );
};

export default LeadDetailsCom;
