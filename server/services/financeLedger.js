import { HttpError } from '../utils/httpError.js';
import { CREDIT_CATEGORIES, DEBIT_CATEGORIES } from '../utils/projectConstants.js';

// The single project cash ledger (project_finance). Every module that moves real money calls postTransaction inside
// ITS OWN database transaction, so the source record and its ledger entry commit or roll back together. The
// (source_module, source_id) unique index guarantees one source payment = at most one ledger entry.
//   CREDIT = money actually received, DEBIT = money actually paid. Commitments and approvals never come through here.

/** Whole paise from a NUMERIC string/number; all comparisons use integers so no float drift is possible. */
export const paise = (value) => Math.round(Number(value) * 100);
export const rupees = (paiseValue) => paiseValue / 100;

/** Posts one cash entry and returns { id, voucher_no }. */
export async function postTransaction(db, { projectId, direction, category, amount, date, sourceModule, sourceId = null, description, paymentMode = null, reference = null, party = null, actorId }) {
    if (!['CREDIT', 'DEBIT'].includes(direction)) throw new Error('Invalid ledger direction');
    if (!(direction === 'CREDIT' ? CREDIT_CATEGORIES : DEBIT_CATEGORIES).includes(category)) throw new Error(`Invalid ledger category ${category}`);
    if (!(paise(amount) > 0)) throw new HttpError(400, 'Amount must be greater than zero');
    try {
        const { rows } = await db.query(
            `INSERT INTO project_finance (project_id, entry_type, category, source, source_module, source_id, vendor_or_party, payment_type, amount, balance, description,
                                          entry_date, payment_mode, reference, recorded_by, voucher_no)
             VALUES ($1, $2, $3, $4, $4, $5, $6, 'Recorded', $7, 0, $8, $9, $10, $11, $12,
                     'VCH-' || lpad(nextval('finance_voucher_seq')::text, 6, '0'))
             RETURNING id, voucher_no`,
            [projectId, direction === 'CREDIT' ? 'income' : 'expense', category, sourceModule, sourceId, party, amount, description ?? null, date, paymentMode, reference, actorId],
        );
        return rows[0];
    } catch (error) {
        if (error.code === '23505' && String(error.constraint).includes('source')) throw new HttpError(409, 'This payment has already been posted to the ledger', 'ALREADY_POSTED');
        throw error;
    }
}
