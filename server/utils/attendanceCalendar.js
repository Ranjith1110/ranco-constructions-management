// Pure day classification for staff attendance. No I/O, so every rule is unit-testable.
// Precedence (documented, proposed): administrator correction > real check-in > holiday > weekly off > approved leave > unmarked.
// Nothing here invents a working-hour threshold: a day with a check-in is Present, and Half Day / Absent exist only through an
// administrator correction. A missing record is "unmarked", never "absent".

export const STATUS = Object.freeze({
  present: { code: 'P', label: 'Present' },
  absent: { code: 'A', label: 'Absent' },
  half_day: { code: '½', label: 'Half day' },
  leave: { code: 'L', label: 'Leave' },
  half_leave: { code: 'L½', label: 'Half-day leave' },
  weekly_off: { code: 'WO', label: 'Weekly off' },
  holiday: { code: 'H', label: 'Holiday' },
  unmarked: { code: '?', label: 'Unmarked' },
  pending: { code: '…', label: 'Not checked in yet' },
  future: { code: '', label: 'Upcoming' },
  not_joined: { code: '–', label: 'Before joining' },
});

const DAY_MS = 86400000;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export { isDate };
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
export function eachDate(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
export const monthRange = (ym) => {
  const from = `${ym}-01`;
  const next = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 1));
  return { from, to: addDays(next.toISOString().slice(0, 10), -1) };
};

const seconds = (a, b) => (a && b ? Math.max(0, Math.round((new Date(b) - new Date(a)) / 1000)) : null);

/** @returns {{date, status, source, flags, duration_seconds, leave_fraction}} */
export function classifyDay({ date, today, joiningDate = null, weeklyOffs = new Set(), holiday = null, session = null, correction = null, leave = null }) {
  const base = { date, flags: [], duration_seconds: null, leave_fraction: 0, source: null, holiday: holiday ?? null };
  if (date > today) return { ...base, status: 'future' };
  if (joiningDate && date < joiningDate) return { ...base, status: 'not_joined' };

  const checkOut = session?.check_out_at ?? correction?.corrected_check_out_at ?? null;
  if (session) base.duration_seconds = seconds(session.check_in_at, checkOut);
  if (session && !checkOut && date < today) base.flags.push('missing_checkout');
  if (correction) base.flags.push('corrected');

  if (correction) return { ...base, status: correction.classification, source: 'correction' };
  if (session) {
    if (holiday) base.flags.push('holiday_worked');
    else if (weeklyOffs.has(weekday(date))) base.flags.push('weekly_off_worked');
    if (leave) base.flags.push('leave_conflict');
    return { ...base, status: 'present', source: 'check_in' };
  }
  if (holiday) return { ...base, status: 'holiday', source: 'holiday' };
  if (weeklyOffs.has(weekday(date))) return { ...base, status: 'weekly_off', source: 'weekly_off' };
  if (leave) return leave.half_day ? { ...base, status: 'half_leave', source: 'leave', leave_fraction: 0.5, leave_pay_class: leave.pay_class } : { ...base, status: 'leave', source: 'leave', leave_fraction: 1, leave_pay_class: leave.pay_class };
  return { ...base, status: date === today ? 'pending' : 'unmarked' };
}

export function summarise(days) {
  const s = { present_days: 0, absent_days: 0, half_days: 0, leave_days: 0, paid_leave_days: 0, unpaid_leave_days: 0, weekly_offs: 0, holidays: 0, unmarked_days: 0, pending_today: 0, missing_checkouts: 0, total_seconds: 0, not_applicable_days: 0, eligible_days: 0, working_days: 0, elapsed_working_days: 0, attendance_percentage: null };
  for (const d of days) {
    if (d.status === 'not_joined') { s.not_applicable_days += 1; continue; } // before the attendance start date: counted nowhere
    s.eligible_days += 1;
    if (d.status !== 'holiday' && d.status !== 'weekly_off') s.working_days += 1;
    if (['present', 'absent', 'half_day', 'leave', 'half_leave', 'unmarked'].includes(d.status)) s.elapsed_working_days += 1;
    if (d.status === 'present') s.present_days += 1;
    else if (d.status === 'absent') s.absent_days += 1;
    else if (d.status === 'half_day') s.half_days += 1;
    else if (d.status === 'weekly_off') s.weekly_offs += 1;
    else if (d.status === 'holiday') s.holidays += 1;
    else if (d.status === 'unmarked') s.unmarked_days += 1;
    else if (d.status === 'pending') s.pending_today += 1;
    else if (d.status === 'leave' || d.status === 'half_leave') {
      s.leave_days += d.leave_fraction;
      if (d.leave_pay_class === 'paid') s.paid_leave_days += d.leave_fraction; else s.unpaid_leave_days += d.leave_fraction;
      if (d.status === 'half_leave') s.unmarked_days += 0.5; // the other half has no record; it is not treated as absence
    }
    if (d.flags.includes('missing_checkout')) s.missing_checkouts += 1;
    if (d.duration_seconds) s.total_seconds += d.duration_seconds;
  }
  // Proposed definition (not an approved payroll policy): worked days (a half day counts 0.5) over the working days that have
  // already passed, leaving out approved leave. Days before the start date, future days and today-before-check-in are not in it.
  const applicable = s.elapsed_working_days - s.leave_days;
  s.attendance_percentage = applicable > 0 ? Math.min(100, Math.round(((s.present_days + 0.5 * s.half_days) / applicable) * 1000) / 10) : null;
  return s;
}
