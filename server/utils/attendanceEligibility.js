import { env } from '../config/env.js';

// ONE definition of "the first date a staff member can have attendance".
//
//   start = the later of
//     (a) the business-timezone calendar date of the account's creation (users.created_at), and
//     (b) the explicit joining date, when one was entered (so a future joining date cannot make someone eligible early).
//
// users.created_at is a TIMESTAMP WITHOUT TIME ZONE written by CURRENT_TIMESTAMP, i.e. wall-clock time in the database
// session's time zone. It is therefore first read in that zone and then converted to the company's business time zone, so an
// account created at 23:30 or 00:30 lands on the right business date whatever zone the database server runs in.
// Nothing is stored: the date is derived, so editing a profile, role or password can never reset it.

const TZ = env.businessTimeZone;
if (!/^[A-Za-z0-9_+\-/]+$/.test(TZ)) throw new Error('BUSINESS_TIMEZONE contains unexpected characters');

/** SQL expression (a DATE) for the attendance start of the users row aliased `alias`. */
export const startDateSql = (alias = 'u') => `GREATEST(((${alias}.created_at AT TIME ZONE current_setting('TimeZone')) AT TIME ZONE '${TZ}')::date, COALESCE(${alias}.joining_date, DATE '0001-01-01'))`;

/** The start date ('YYYY-MM-DD') for one user, or null when the user does not exist. */
export async function attendanceStartDate(db, userId) {
  const row = (await db.query(`SELECT ${startDateSql('u')}::text AS start FROM users u WHERE u.id = $1`, [userId])).rows[0];
  return row?.start ?? null;
}
