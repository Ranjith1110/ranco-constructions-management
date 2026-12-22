import { INTERNAL_ROLES } from './roles.js';

// Registered staff who use My Attendance: the internal roles that already have it in their workspace. The administrator manages
// attendance (Staff Attendance) but does not check in; Client and Vendor are external and are never treated as employees.
export const STAFF_ATTENDANCE_ROLES = Object.freeze(INTERNAL_ROLES.filter((role) => role !== 'admin'));
export const LEAVE_TYPES = Object.freeze({ casual: 'Casual', sick: 'Sick', earned: 'Earned', unpaid: 'Unpaid', other: 'Other' });
export const CORRECTION_CLASSES = Object.freeze({ present: 'Present', absent: 'Absent', half_day: 'Half day' });
export const MAX_RANGE_DAYS = 366;
