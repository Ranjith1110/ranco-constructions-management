export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const formatClock = (value, timeZone) => {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone }).toLowerCase();
};
export const formatDuration = (seconds) => {
    if (seconds === null || seconds === undefined) return '—';
    const total = Math.max(0, Math.round(seconds));
    return `${Math.floor(total / 3600)}h ${String(Math.floor((total % 3600) / 60)).padStart(2, '0')}m`;
};
export const longDate = (value) => {
    if (typeof value !== 'string') return '—';
    const [y, m, d] = value.slice(0, 10).split('-').map(Number);
    return `${d} ${MONTH_NAMES[m - 1]?.slice(0, 3)} ${y}`;
};
export const monthTitle = (month) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
export const shiftMonth = (month, delta) => {
    const date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + delta, 1));
    return date.toISOString().slice(0, 7);
};
/** Monday-first column (0-6) of the first day of the month. */
export const leadingBlanks = (month) => (new Date(`${month}-01T00:00:00Z`).getUTCDay() + 6) % 7;

export const STATUS_TONE = { present: 'success', absent: 'danger', half_day: 'warning', leave: 'info', half_leave: 'info', weekly_off: 'neutral', holiday: 'purple', unmarked: 'orange', pending: 'neutral', future: 'neutral', not_joined: 'neutral' };
export const REQUEST_TONE = { pending: 'warning', approved: 'success', rejected: 'danger', cancelled: 'neutral' };
export const LOCATION_LABEL = { office: 'Office', project_site: 'Project site', site_visit_exception: 'Approved site visit', not_required: 'Not required' };
export const VERIFICATION_LABEL = { verified: 'Location verified', exception: 'Approved exception', not_required: 'No location needed' };
export const LEAVE_TYPE_LABEL = { casual: 'Casual', sick: 'Sick', earned: 'Earned', unpaid: 'Unpaid', other: 'Other' };
export const STATUS_LEGEND = [['present', 'P', 'Present'], ['absent', 'A', 'Absent'], ['half_day', '½', 'Half day'], ['leave', 'L', 'Leave'], ['weekly_off', 'WO', 'Weekly off'], ['holiday', 'H', 'Holiday'], ['unmarked', '?', 'Unmarked']];
export const newKey = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : `k${Date.now()}${Math.random().toString(36).slice(2, 10)}`).slice(0, 40);
