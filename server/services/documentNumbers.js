import { env } from '../config/env.js';

// Concurrency-safe document numbers: one counter row per (kind, year). The UPSERT takes the row lock, so two simultaneous
// requests can never receive the same number, and a rolled-back transaction gives its number back (no gaps from failures).
// Format: PREFIX-YYYY-0001 (the year is the business-time-zone year of the document date).
const PREFIX = { quotation: 'QTN', purchase_order: 'PO', bid_package: 'BID', estimate: 'EST', goods_receipt: 'GRN', inventory_issue: 'ISS', inventory_transfer: 'TRF', inventory_return: 'RTN', inventory_adjustment: 'ADJ' };

export async function nextNumber(db, kind, onDate) {
    if (!PREFIX[kind]) throw new Error(`Unknown document kind ${kind}`);
    const year = Number((onDate ?? new Intl.DateTimeFormat('en-CA', { timeZone: env.businessTimeZone, year: 'numeric' }).format(new Date())).slice(0, 4));
    const { rows } = await db.query(
        `INSERT INTO document_sequences (kind, year, last_value) VALUES ($1, $2, 1)
         ON CONFLICT (kind, year) DO UPDATE SET last_value = document_sequences.last_value + 1 RETURNING last_value`, [kind, year]);
    return `${PREFIX[kind]}-${year}-${String(rows[0].last_value).padStart(4, '0')}`;
}
