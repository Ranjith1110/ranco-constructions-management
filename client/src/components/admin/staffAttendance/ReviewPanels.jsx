import { useState } from 'react';
import Button from '../../common/Button';
import { Badge, Dialog, EmptyPanel, ErrorNotice, FormError, SelectField } from '../../common/projects/projectUi';
import { messageOf, useResource } from '../../common/projects/projectHooks';
import { textareaClasses } from '../../common/projects/projectStyles';
import { LEAVE_TYPE_LABEL, REQUEST_TONE, longDate } from '../../common/attendance/attendanceFormat';
import { staffApi } from './staffApi';

const FILTERS = ['pending', 'approved', 'rejected', 'cancelled', ''];
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** Approve or reject one request. Leave also needs a Paid / Unpaid classification; a rejection needs a reason. */
const DecisionDialog = ({ kind, item, decision, onClose, onDone }) => {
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
        <Dialog id="review-decision" title={`${approve ? 'Approve' : 'Reject'} ${kind === 'leave' ? 'leave request' : 'site-visit request'}`} onClose={busy ? () => {} : onClose}
            footer={<><Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? 'Saving…' : approve ? 'Approve' : 'Reject'} variant={approve ? 'primary' : 'danger'} onClick={submit} disabled={busy || (kind === 'leave' && approve && !payClass) || (!approve && !notes.trim())} /></>}>
            <p className="font-semibold text-(--cms-ink)">{item.user_name}</p>
            <p className="text-xs text-(--cms-muted)">{kind === 'leave' ? `${LEAVE_TYPE_LABEL[item.leave_type]} · ${longDate(item.from_date)}${item.to_date !== item.from_date ? ` to ${longDate(item.to_date)}` : ''} · ${item.days} day(s)` : `${longDate(item.visit_date)} · ${item.purpose}`}</p>
            {kind === 'leave' && approve && (
                <SelectField label="Paid or unpaid" required value={payClass} onChange={setPayClass} placeholder="Choose" options={[{ value: 'paid', label: 'Paid leave' }, { value: 'unpaid', label: 'Unpaid leave' }]} />
            )}
            {kind === 'leave' && approve && <p className="text-xs text-(--cms-muted)">This only classifies the leave. Salary is not changed automatically; no deduction policy has been approved.</p>}
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">{approve ? 'Notes (optional)' : 'Reason for rejecting'}
                <textarea rows={3} maxLength={300} className={`${textareaClasses} font-normal`} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
            <FormError message={error} />
        </Dialog>
    );
};

const ReviewList = ({ kind }) => {
    const [status, setStatus] = useState('pending');
    const [acting, setActing] = useState(null);
    const load = kind === 'leave' ? staffApi.leaves : staffApi.visits;
    const { data, error, reload } = useResource((signal) => load({ status: status || undefined, limit: 50 }, signal), [status, kind]);
    const items = data ? (kind === 'leave' ? data.leaves : data.requests) : [];
    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-1" role="group" aria-label="Filter requests">
                {FILTERS.map((s) => <button key={s || 'all'} type="button" className="cms-button" data-variant={status === s ? 'primary' : 'secondary'} onClick={() => setStatus(s)}>{s ? `${cap(s)}${data?.counts?.[s] !== undefined ? ` (${data.counts[s]})` : ''}` : 'All'}</button>)}
            </div>
            {error && !data ? <ErrorNotice message={error} onRetry={reload} /> : !data ? <p role="status" className="text-[13px] text-(--cms-muted)">Loading…</p> : items.length === 0 ? (
                <EmptyPanel title="Nothing to review">{status === 'pending' ? 'There are no requests waiting for a decision.' : 'No requests match this filter.'}</EmptyPanel>
            ) : (
                <ul className="m-0 grid list-none gap-2 p-0">
                    {items.map((r) => (
                        <li key={r.id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-(--cms-line) p-3 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0">
                                <p className="font-semibold text-(--cms-ink)">{r.user_name}{r.employee_id ? ` · ${r.employee_id}` : ''}</p>
                                <p className="text-xs text-(--cms-ink-2)">{kind === 'leave' ? `${LEAVE_TYPE_LABEL[r.leave_type]} · ${longDate(r.from_date)}${r.to_date !== r.from_date ? ` to ${longDate(r.to_date)}` : ''}${r.half_day ? ' (half day)' : ''} · ${r.days} day(s)${r.pay_class ? ` · ${r.pay_class}` : ''}` : `${longDate(r.visit_date)} · ${r.purpose} · ${r.location_text}${r.project_name ? ` · ${r.project_name}` : ''}`}</p>
                                <p className="mt-1 break-words text-xs text-(--cms-muted)">{r.reason}{r.notes ? ` (${r.notes})` : ''}</p>
                                {r.reviewed_at && <p className="mt-1 text-xs text-(--cms-muted)">{cap(r.status)} by {r.reviewed_by_name ?? 'an administrator'} on {longDate(r.reviewed_at)}{r.review_notes ? `: ${r.review_notes}` : ''}</p>}
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-2">
                                <Badge tone={REQUEST_TONE[r.status]}>{cap(r.status)}</Badge>
                                {r.status === 'pending' && <><Button text="Approve" variant="primary" onClick={() => setActing({ item: r, decision: 'approve' })} /><Button text="Reject" variant="secondary" onClick={() => setActing({ item: r, decision: 'reject' })} /></>}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {acting && <DecisionDialog kind={kind} item={acting.item} decision={acting.decision} onClose={() => setActing(null)} onDone={() => { setActing(null); reload(); }} />}
        </div>
    );
};

export const LeaveReview = () => <ReviewList kind="leave" />;
export const SiteVisitReview = () => <ReviewList kind="visit" />;
