import { useState } from 'react';
import { FiCheckCircle, FiMapPin } from 'react-icons/fi';
import { Badge, ConfirmDialog, ErrorNotice, FormError } from '../projects/projectUi';
import { messageOf, useResource } from '../projects/projectHooks';
import { attendanceApi } from './attendanceApi';
import { REQUEST_TONE, longDate, newKey } from './attendanceFormat';

const inputClasses = 'w-full rounded-lg border border-(--cms-line) bg-white px-3 py-2.5 text-[13px] font-medium text-(--cms-ink-2) shadow-sm outline-none transition-all duration-200 hover:border-(--cms-line-strong) focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:bg-(--cms-subtle) disabled:opacity-60 dark:bg-(--cms-sunken) dark:placeholder:text-(--cms-muted) dark:focus:border-primary';

/**
 * "Request a site visit" (the approved inline form). The form has one text box for the site and the reason; the request API
 * keeps a purpose, a location and a reason, so the same sentence is sent for each (up to 200 characters).
 */
export const SiteVisitForm = ({ onSaved }) => {
    const [date, setDate] = useState('');
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [sent, setSent] = useState(false);
    const [key, setKey] = useState(newKey);
    const submit = async (event) => {
        event.preventDefault();
        const what = text.trim();
        if (!date) { setError('Choose the date of the visit'); return; }
        if (!what) { setError('Say which site and why'); return; }
        setBusy(true); setError('');
        try {
            await attendanceApi.requestVisit({ visit_date: date, purpose: what, location_text: what, reason: what }, key);
            setDate(''); setText(''); setKey(newKey()); setSent(true); onSaved();
        } catch (err) { setError(messageOf(err)); }
        setBusy(false);
    };
    return (
        <form onSubmit={submit} noValidate className="cms-panel p-4">
            <h3 className="flex items-center gap-2 text-[15px] font-bold text-(--cms-ink)"><FiMapPin size={16} className="text-(--cms-ink-2)" aria-hidden="true" />Request a site visit</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-(--cms-muted)">Going straight to a site instead of the office? Once your Admin approves, you can check in from anywhere on that date.</p>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-12">
                <div className="flex flex-col gap-1.5 sm:col-span-5">
                    <label htmlFor="visit-date" className="text-xs font-semibold text-(--cms-muted)">Date</label>
                    <input id="visit-date" type="date" value={date} onChange={(e) => { setSent(false); setDate(e.target.value); }} className={inputClasses} />
                </div>
                <div className="flex flex-col gap-1.5 sm:col-span-7">
                    <label htmlFor="visit-text" className="text-xs font-semibold text-(--cms-muted)">Site and reason</label>
                    <input id="visit-text" type="text" maxLength={200} value={text} onChange={(e) => { setSent(false); setText(e.target.value); }} className={inputClasses} />
                </div>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
                <div>{sent && <span role="status" className="inline-flex items-center gap-1.5 text-xs font-semibold text-(--cms-success)"><FiCheckCircle size={14} aria-hidden="true" /> Site visit request sent</span>}</div>
                <button type="submit" disabled={busy} className="rounded-lg bg-(--cms-brand-fill) px-5 py-2.5 text-xs font-semibold text-(--cms-on-brand) transition-colors hover:bg-(--cms-brand-hover) disabled:opacity-60">{busy ? 'Sending…' : 'Send Request'}</button>
            </div>
            <FormError message={error} />
        </form>
    );
};

export const SiteVisitList = ({ refreshKey, onChanged }) => {
    const [cancelling, setCancelling] = useState(null);
    const [busy, setBusy] = useState(false);
    const [cancelError, setCancelError] = useState('');
    const { data, error, reload } = useResource((signal) => attendanceApi.visits({ limit: 50 }, signal), [refreshKey]);
    const cancel = async () => {
        setBusy(true); setCancelError('');
        try { await attendanceApi.cancelVisit(cancelling.id); setCancelling(null); reload(); onChanged(); } catch (err) { setCancelError(messageOf(err)); }
        setBusy(false);
    };
    return (
        <div className="cms-panel p-4">
            <h3 className="text-[15px] font-bold text-(--cms-ink)">My site visit requests</h3>
            {error && !data ? <div className="mt-3"><ErrorNotice message={error} onRetry={reload} /></div> : !data ? <p role="status" className="mt-3 text-xs text-(--cms-muted)">Loading…</p> : data.requests.length === 0 ? (
                <p className="mt-3 text-xs font-medium text-(--cms-muted)">No requests yet.</p>
            ) : (
                <div className="mt-4 flex flex-col divide-y divide-(--cms-line)">
                    {data.requests.map((r) => (
                        <div key={r.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                            <div className="min-w-0">
                                <p className="text-xs font-bold text-(--cms-ink)">{longDate(r.visit_date)}</p>
                                <p className="mt-1 break-words text-xs text-(--cms-ink-2)">{r.purpose}</p>
                                {r.reviewed_at && <p className="mt-1 text-xs text-(--cms-muted)">{r.status === 'approved' ? 'Approved' : 'Rejected'} by {r.reviewed_by_name ?? 'an administrator'} on {longDate(r.reviewed_at)}{r.review_notes ? `: ${r.review_notes}` : ''}</p>}
                                {r.used && <p className="mt-1 text-xs text-(--cms-muted)">Used for a check-in.</p>}
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-2">
                                <Badge tone={REQUEST_TONE[r.status]}>{r.status[0].toUpperCase() + r.status.slice(1)}</Badge>
                                {(r.status === 'pending' || (r.status === 'approved' && !r.used)) && <button type="button" className="cms-button" data-variant="secondary" onClick={() => { setCancelError(''); setCancelling(r); }}>Cancel</button>}
                            </div>
                        </div>
                    ))}
                </div>
            )}
            {cancelling && <ConfirmDialog id="visit-cancel" title="Cancel this request?" confirmText="Cancel request" busy={busy} error={cancelError} onConfirm={cancel} onCancel={() => setCancelling(null)}>Site visit on {longDate(cancelling.visit_date)} will be cancelled.</ConfirmDialog>}
        </div>
    );
};
