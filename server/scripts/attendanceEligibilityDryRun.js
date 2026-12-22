// READ-ONLY report. Lists attendance-related records dated BEFORE the user's attendance start date
// (start = later of the business-timezone date of users.created_at and the joining date).
// It never modifies or deletes anything. Pre-start records are already ignored by every calculation
// (My Attendance, calendars, summaries, monitoring, exports, payroll), so no correction is required for correct figures.
// Any cleanup of these rows needs explicit approval and is intentionally not implemented here.
// Usage: node scripts/attendanceEligibilityDryRun.js
import 'dotenv/config';
import pool from '../config/db.js';
import { startDateSql } from '../utils/attendanceEligibility.js';

const start = startDateSql('u');
const queries = {
  sessions: `SELECT s.id, s.user_id, s.work_date::text AS record_date, ${start}::text AS start_date FROM staff_attendance_sessions s JOIN users u ON u.id = s.user_id WHERE s.work_date < ${start}`,
  corrections: `SELECT c.id, c.user_id, c.work_date::text AS record_date, ${start}::text AS start_date FROM staff_attendance_corrections c JOIN users u ON u.id = c.user_id WHERE c.work_date < ${start}`,
  leave_requests: `SELECT l.id, l.user_id, l.from_date::text AS record_date, ${start}::text AS start_date FROM leave_requests l JOIN users u ON u.id = l.user_id WHERE l.from_date < ${start}`,
  site_visits: `SELECT v.id, v.user_id, v.visit_date::text AS record_date, ${start}::text AS start_date FROM site_visit_requests v JOIN users u ON u.id = v.user_id WHERE v.visit_date < ${start}`,
};
let total = 0;
for (const [name, sql] of Object.entries(queries)) {
  const rows = (await pool.query(sql)).rows;
  total += rows.length;
  console.log(`${name}: ${rows.length} record(s) dated before the user's attendance start`);
  for (const r of rows.slice(0, 50)) console.log(`  id ${r.id} user ${r.user_id} dated ${r.record_date} (starts ${r.start_date})`);
  if (rows.length > 50) console.log(`  ... and ${rows.length - 50} more`);
}
console.log(total ? 'No changes were made. These records are ignored in calculations; removing them requires explicit approval.' : 'No pre-start records found.');
await pool.end();
