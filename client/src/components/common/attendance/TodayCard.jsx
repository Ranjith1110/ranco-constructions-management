import { useEffect, useRef, useState } from 'react';
import { FiCheckCircle, FiClock, FiLogIn, FiLogOut, FiMapPin } from 'react-icons/fi';
import { attendanceApi } from './attendanceApi';
import { formatClock, formatDuration, longDate, newKey } from './attendanceFormat';
import { messageOf } from '../projects/projectHooks';
import { readPosition } from './geolocate';
import { deviceHints } from './deviceHints';
import { usePermissions } from '../permissions/permissionContext';

const RETRY_CODES = new Set(['LOCATION_REQUIRED', 'LOCATION_OUTSIDE', 'LOCATION_POOR_ACCURACY', 'LOCATION_INVALID', 'LOCATION_STALE']);
// The date shown is the server's business date, so it cannot disagree with the day attendance is recorded for.
const weekdayDate = (date) => `${new Date(`${date}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' })}, ${longDate(date)}`;

const placeLine = (recorded, address) => (recorded ? (address || 'Location recorded') : 'Location not recorded');

/**
 * Today's card (the approved layout): date, clock, In / Out, and one large button. The server decides every outcome; the
 * device location is read once per press, sent with that request, and the screen only changes after the server accepts it.
 */
const TodayCard = ({ data, onChanged }) => {
    const { can } = usePermissions();
    const { session, requirements: need, state, timezone } = data;
    const [busy, setBusy] = useState('');
    const [problem, setProblem] = useState(null); // { message, action: 'in' | 'out', retry: boolean, canSkip: boolean }
    const [clockMs, setClockMs] = useState(() => Date.parse(data.server_time)); // starts at the server's time; the card is rebuilt on every refresh
    const keys = useRef({ in: newKey(), out: newKey() });
    useEffect(() => {
        const offset = Date.parse(data.server_time) - Date.now();
        const timer = setInterval(() => setClockMs(Date.now() + offset), 30000);
        return () => clearInterval(timer);
    }, [data.server_time]);
    const clock = new Date(clockMs).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: timezone }).toLowerCase();

    const press = async (action, { skipLocation = false } = {}) => {
        if (busy) return;
        setBusy(action); setProblem(null);
        let reading = {}; let readError = null;
        if (!skipLocation) {
            try { reading = await readPosition(); } catch (err) { readError = err; }
        }
        // A required check-in cannot go ahead without a reading. Anything else may continue, but only after the person says so.
        const locationNeeded = action === 'in' && need.location_required;
        if (readError && !skipLocation) {
            setProblem({ message: readError.message, action, retry: true, canSkip: !locationNeeded });
            setBusy('');
            return;
        }
        try {
            const payload = { ...reading, device: await deviceHints() };
            if (action === 'in') await attendanceApi.checkIn(payload, keys.current.in);
            else await attendanceApi.checkOut(payload, keys.current.out);
            keys.current = { in: newKey(), out: newKey() };
            onChanged();
        } catch (err) {
            setProblem({ message: messageOf(err), action, retry: RETRY_CODES.has(err.code), canSkip: false });
        }
        setBusy('');
    };

    const done = state === 'checked_out';
    const exception = need.exception_today;
    const prev = data.previous_open_session;
    const elapsed = session ? session.duration_seconds : null;
    return (
        <div className="cms-panel p-4" aria-labelledby="today-title">
            <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                    <p className="text-xs font-semibold text-(--cms-muted)">Today</p>
                    <h2 id="today-title" className="mt-1 text-xl font-bold tracking-tight text-(--cms-ink)">{weekdayDate(data.business_date)}</h2>
                    <p className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-(--cms-muted)"><FiClock size={12} aria-hidden="true" /> {clock}</p>
                </div>
                <div className="flex shrink-0 items-center gap-4 text-right">
                    <div><p className="text-xs font-semibold text-(--cms-muted)">In</p><p className="mt-1 text-sm font-bold text-(--cms-ink-2) tabular-nums">{session ? formatClock(session.check_in_at, timezone) : '—'}</p></div>
                    <div><p className="text-xs font-semibold text-(--cms-muted)">Out</p><p className="mt-1 text-sm font-bold text-(--cms-ink-2) tabular-nums">{session?.check_out_at ? formatClock(session.check_out_at, timezone) : '—'}</p></div>
                </div>
            </div>

            {session && (
                <dl className="mt-3 grid gap-1 text-xs text-(--cms-muted)">
                    <div className="flex items-start gap-1.5"><FiMapPin size={12} className="mt-0.5 shrink-0" aria-hidden="true" /><span><strong className="font-semibold text-(--cms-ink-2)">Check-in:</strong> {placeLine(session.location_recorded, session.check_in_address)}</span></div>
                    {session.check_out_at && <div className="flex items-start gap-1.5"><FiMapPin size={12} className="mt-0.5 shrink-0" aria-hidden="true" /><span><strong className="font-semibold text-(--cms-ink-2)">Check-out:</strong> {placeLine(session.check_out_location_recorded, session.check_out_address)}</span></div>}
                    {done && <div className="flex items-start gap-1.5"><FiClock size={12} className="mt-0.5 shrink-0" aria-hidden="true" /><span><strong className="font-semibold text-(--cms-ink-2)">Worked:</strong> {formatDuration(elapsed)}</span></div>}
                </dl>
            )}

            <div className="mt-3">
                {!can('attendance.check_in') ? (
                    <p className="text-xs font-medium text-(--cms-muted)">Checking in and out has been turned off for your account.</p>
                ) : !done ? (
                    <button type="button" onClick={() => press(state === 'checked_in' ? 'out' : 'in')} disabled={Boolean(busy) || (state === 'not_checked_in' ? !data.can_check_in : !data.can_check_out)}
                        className={`inline-flex min-h-11 items-center gap-2 rounded-lg px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition-all disabled:cursor-not-allowed disabled:opacity-60 ${state === 'not_checked_in' ? 'bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-700 dark:hover:bg-emerald-800' : 'bg-rose-600 hover:bg-rose-700 dark:bg-rose-700 dark:hover:bg-rose-800'}`}>
                        {state === 'not_checked_in' ? <FiLogIn size={14} aria-hidden="true" /> : <FiLogOut size={14} aria-hidden="true" />}
                        {busy ? (busy === 'in' ? 'Checking in…' : 'Checking out…') : state === 'not_checked_in' ? 'CHECK IN' : 'CHECK OUT'}
                    </button>
                ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-(--cms-success-line) bg-(--cms-success-bg) px-4 py-2 text-xs font-semibold text-(--cms-success)"><FiCheckCircle size={14} aria-hidden="true" /> Day completed</span>
                )}
            </div>

            <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-(--cms-muted)">
                <FiMapPin size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>Your location is recorded once when you check in and once when you check out. It is not tracked in between.{need.location_required ? ` Your company requires a location check${need.office_restricted ? ' at the office' : ''}${need.project_sites.length ? `${need.office_restricted ? ' or' : ' at'} your project site (${need.project_sites.map((s) => s.name).join(', ')})` : ''} for check-in.` : ''}</span>
            </p>
            {!data.can_check_in && state === 'not_checked_in' && data.attendance_start_date && data.attendance_start_date > data.business_date && (
                <p role="status" className="mt-2 text-xs font-medium text-(--cms-warning)">Your attendance starts on {longDate(data.attendance_start_date)}.</p>
            )}
            {exception && !session && <p role="status" className="mt-2 text-xs font-medium text-(--cms-success)">Your site-visit request for today is approved: {exception.purpose}.</p>}
            {need.pending_exception_today && !session && <p role="status" className="mt-2 text-xs font-medium text-(--cms-warning)">Your site-visit request for today is waiting for an administrator.</p>}
            {prev && <p role="alert" className="mt-2 text-xs font-medium text-(--cms-warning)">You have no check-out for {longDate(prev.work_date)}. It stays marked as missing until an administrator corrects it; it does not stop you checking in today.</p>}
            {problem && (
                <div role="alert" className="mt-3 flex flex-col gap-2 rounded-lg border border-(--cms-line) p-3 text-xs font-medium text-(--cms-danger)">
                    <p>{problem.message}</p>
                    <div className="flex flex-wrap gap-2">
                        {problem.retry && <button type="button" className="cms-button" data-variant="secondary" onClick={() => press(problem.action)} disabled={Boolean(busy)}><FiMapPin size={14} aria-hidden="true" />Retry location</button>}
                        {problem.canSkip && <button type="button" className="cms-button" data-variant="secondary" onClick={() => press(problem.action, { skipLocation: true })} disabled={Boolean(busy)}>{problem.action === 'in' ? 'Check in' : 'Check out'} without location</button>}
                    </div>
                </div>
            )}
            {data.can_check_in && need.location_required && exception && (
                <div className="mt-3"><button type="button" className="cms-button" data-variant="secondary" onClick={() => press('in', { skipLocation: true })} disabled={Boolean(busy)}><FiClock size={14} aria-hidden="true" />Check in without location (approved site visit)</button></div>
            )}
        </div>
    );
};

export default TodayCard;
