// Company scoping of user rows. An account without a company (only possible for rows written before companies existed, or
// directly in the database) counts as belonging to the company that owns the business data.
export const PRIMARY_COMPANY_SQL = '(SELECT id FROM companies WHERE data_access)';

/** The user's effective company id, as SQL. */
export const companyOf = (alias = 'users') => `COALESCE(${alias}.company_id, ${PRIMARY_COMPANY_SQL})`;

/** True for people who work with the business data: excludes accounts of other companies from rosters and pickers. */
export const worksOnBusinessData = (alias = 'users') => `NOT EXISTS (SELECT 1 FROM companies co WHERE co.id = ${alias}.company_id AND NOT co.data_access)`;
