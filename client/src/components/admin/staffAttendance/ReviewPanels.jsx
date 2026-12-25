import { useState } from 'react';
import Button from '../../common/Button';
import { Badge, Dialog, EmptyPanel, ErrorNotice, FormError, SelectField } from '../../common/projects/projectUi';
import { messageOf, useResource } from '../../common/projects/projectHooks';
import { textareaClasses } from '../../common/projects/projectStyles';
import { LEAVE_TYPE_LABEL, REQUEST_TONE, longDate } from '../../common/attendance/attendanceFormat';
import { staffApi } from './staffApi';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const FILTERS = ['pending', 'approved', 'rejected', 'cancelled', ''];
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** Approve or reject one request. Leave also needs a Paid / Unpaid classification; a rejection needs a reason. */
const DecisionDialog = ({ kind, item, decision, onClose, onDone }) => {
    useLanguage();
    const [payClass, setPayClass] = useState(kind === 'leave' && item.leave_type === 'unpaid' ? 'unpaid' : '');
    const [notes, setNotes] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const approve = decision === 'approve';
    const submit = async () => {
        setBusy(true); setError('');
        try {
            const body = { decision, notes, ...(kind === 'leave' && approve ? { pay_class: payClass } : {}) };
            await (kind === 'leave' ? staffApi.reviewLeave(item.id, body) : staffApi.reviewVisit(item.id, body));
            onDone();
        } catch (err) { setError(messageOf(err)); setBusy(false); }
    };
    return (
        <Dialog id="review-decision" title={`${approve ? tr('common:more.t7b2c7f14') : tr('common:more.t2b03b592')} ${kind === 'leave' ? tr('common:more.td9206cb6') : tr('common:more.t0b243f1a')}`} onClose={busy ? () => {} : onClose}
            footer={<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? tr('common:shared.saving') : approve ? tr('common:shared.approve') : tr('common:shared.reject')} variant={approve ? 'primary' : 'danger'} onClick={submit} disabled={busy || (kind === 'leave' && approve && !payClass) || (!approve && !notes.trim())} /></>}>
            <p className="font-semibold text-(--cms-ink)">{item.user_name}</p>
            <p className="text-xs text-(--cms-muted)">{kind === 'leave' ? `${LEAVE_TYPE_LABEL[item.leave_type]} · ${longDate(item.from_date)}${item.to_date !== item.from_date ? ` to ${longDate(item.to_date)}` : ''} · ${item.days} day(s)` : `${longDate(item.visit_date)} · ${item.purpose}`}</p>
            {kind === 'leave' && approve && (
                <SelectField label={tr('attendance:ReviewPanels.paidOrUnpaid')} required value={payClass} onChange={setPayClass} placeholder={tr('attendance:ReviewPanels.choose')} options={[{ value: 'paid', label: tr('attendance:ReviewPanels.paidLeave') }, { value: 'unpaid', label: tr('attendance:ReviewPanels.unpaidLeave') }]} />
            )}
            {kind === 'leave' && approve && <p className="text-xs text-(--cms-muted)">{tr('attendance:ReviewPanels.thisOnlyClassifiesTheLeave')}</p>}
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">{approve ? tr('common:shared.notesOptional') : tr('attendance:ReviewPanels.reasonForRejecting')}
                <textarea rows={3} maxLength={300} className={`${textareaClasses} font-normal`} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
            <FormError message={error} />
        </Dialog>
    );
};

const ReviewList = ({ kind }) => {
    useLanguage();
    const [status, setStatus] = useState('pending');
    const [acting, setActing] = useState(null);
    const load = kind === 'leave' ? staffApi.leaves : staffApi.visits;
    const { data, error, reload } = useResource((signal) => load({ status: status || undefined, limit: 50 }, signal), [status, kind]);
    const items = data ? (kind === 'leave' ? data.leaves : data.requests) : [];
    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-1" role="group" aria-label={tr('attendance:ReviewPanels.filterRequests')}>
                {FILTERS.map((s) => <button key={s || 'all'} type="button" className="cms-button" data-variant={status === s ? 'primary' : 'secondary'} onClick={() => setStatus(s)}>{s ? `${cap(s)}${data?.counts?.[s] !== undefined ? ` (${data.counts[s]})` : ''}` : tr('common:shared.all')}</button>)}
            </div>
            {error && !data ? <ErrorNotice message={error} onRetry={reload} /> : !data ? <p role="status" className="text-[13px] text-(--cms-muted)">{tr('common:shared.loading')}</p> : items.length === 0 ? (
                <EmptyPanel title={tr('attendance:ReviewPanels.nothingToReview')}>{status === 'pending' ? tr('attendance:ReviewPanels.thereAreNoRequestsWaiting') : tr('attendance:ReviewPanels.noRequestsMatchThisFilter')}</EmptyPanel>
            ) : (
                <ul className="m-0 grid list-none gap-2 p-0">
                    {items.map((r) => (
                        <li key={r.id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-(--cms-line) p-3 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0">
                                <p className="font-semibold text-(--cms-ink)">{r.user_name}{r.employee_id ? ` · ${r.employee_id}` : ''}</p>
                                <p className="text-xs text-(--cms-ink-2)">{kind === 'leave' ? `${LEAVE_TYPE_LABEL[r.leave_type]} · ${longDate(r.from_date)}${r.to_date !== r.from_date ? ` to ${longDate(r.to_date)}` : ''}${r.half_day ? ' (half day)' : ''} · ${r.days} day(s)${r.pay_class ? ` · ${r.pay_class}` : ''}` : `${longDate(r.visit_date)} · ${r.purpose} · ${r.location_text}${r.project_name ? ` · ${r.project_name}` : ''}`}</p>
                                <p className="mt-1 break-words text-xs text-(--cms-muted)">{r.reason}{r.notes ? ` (${r.notes})` : ''}</p>
                                {r.reviewed_at && <p className="mt-1 text-xs text-(--cms-muted)">{tr('attendance:msg.reviewedBy', { status: cap(r.status), name: r.reviewed_by_name ?? tr('attendance:msg.anAdministrator'), date: longDate(r.reviewed_at) })}{r.review_notes ? `: ${r.review_notes}` : ''}</p>}
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-2">
                                <Badge tone={REQUEST_TONE[r.status]}>{tv(cap(r.status))}</Badge>
                                {r.status === 'pending' && <><Button text={tr('common:shared.approve')} variant="primary" onClick={() => setActing({ item: r, decision: 'approve' })} /><Button text={tr('common:shared.reject')} variant="secondary" onClick={() => setActing({ item: r, decision: 'reject' })} /></>}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {acting && <DecisionDialog kind={kind} item={acting.item} decision={acting.decision} onClose={() => setActing(null)} onDone={() => { setActing(null); reload(); }} />}
        </div>
    );
};

export const LeaveReview = () => {
    useLanguage();
    return <ReviewList kind="leave" />;
};
export const SiteVisitReview = () => {
    useLanguage();
    return <ReviewList kind="visit" />;
};
