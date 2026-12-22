import pool from '../config/db.js';
import { listLeads, findPossibleDuplicates } from '../models/leadModel.js';
import * as authModel from '../models/authModel.js';
import { insertActivity } from '../models/leadActivityModel.js';
import { HttpError } from '../utils/httpError.js';
import { EVENT_TYPES, LEAD_SOURCES, LEAD_STAGES, STAGE_LABELS } from '../utils/leadConstants.js';
import { withTransaction } from '../utils/transaction.js';
import { FIELD_PARSERS } from './leadService.js';

// CSV import / export for Lead Management. This is Vasantha's own design (the reference app's Import and Export buttons were never
// opened during the analysis): a documented column set, a dry-run preview, row-level validation, duplicates SKIPPED (never
// overwritten), and spreadsheet-formula-safe output.

export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const EXPORT_CAP = 20000;

export const COLUMNS = [
    { key: 'name', header: 'Name', note: 'Required' },
    { key: 'phone', header: 'Phone', note: 'Phone or Email is required (7 to 15 digits)' },
    { key: 'email', header: 'Email', note: 'Phone or Email is required' },
    { key: 'company', header: 'Company', note: 'Optional' },
    { key: 'location', header: 'Location', note: 'Optional' },
    { key: 'project_type', header: 'Project Type', note: 'Optional' },
    { key: 'budget', header: 'Budget', note: 'Optional amount in rupees, 0 or more' },
    { key: 'source', header: 'Source', note: `Optional, one of: ${LEAD_SOURCES.join(', ')} (default Walk-in)` },
    { key: 'priority', header: 'Priority', note: 'Optional: High, Medium or Low (default Medium)' },
    { key: 'requirement', header: 'Requirement', note: 'Optional' },
];

/* --------------------------------- CSV --------------------------------- */

/** Prefixes cells that a spreadsheet would run as a formula, so exported or re-exported data can never execute. */
export function safeCell(value) {
    if (value === null || value === undefined) return '';
    let text = String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const toCsv = (headers, rows) => `\uFEFF${[headers.map(safeCell).join(','), ...rows.map((row) => row.map(safeCell).join(','))].join('\r\n')}\r\n`;

/** Minimal RFC 4180 parser (quoted fields, doubled quotes, CRLF/LF, BOM). */
export function parseCsv(text) {
    const source = text.replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < source.length; i += 1) {
        const ch = source[i];
        if (quoted) {
            if (ch === '"') {
                if (source[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
            } else field += ch;
        } else if (ch === '"' && field === '') quoted = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && source[i + 1] === '\n') i += 1;
            row.push(field); field = '';
            if (row.some((cell) => cell.trim() !== '')) rows.push(row);
            row = [];
        } else field += ch;
    }
    if (quoted) throw new HttpError(400, 'The CSV has an unclosed quote');
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
    return rows;
}

// A leading apostrophe added by safeCell() on export is removed again on import so a round trip is lossless.
const unprefix = (value) => (/^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value);

/* -------------------------------- export -------------------------------- */

export function importTemplate() {
    const sample = ['Asha Kumar', '+91 98765 43210', 'asha@example.com', 'Example Builders', 'Chennai', 'Residential', '2500000', 'Referral', 'Medium', '3BHK villa, wants to start next quarter'];
    return toCsv(COLUMNS.map((c) => c.header), [sample]);
}

export async function exportCsv(filters, sort) {
    const rows = [];
    for (let page = 1; rows.length < EXPORT_CAP; page += 1) {
        const batch = await listLeads(pool, filters, { page, limit: 500, sort: sort?.sort ?? 'created_at', order: sort?.order ?? 'desc' });
        rows.push(...batch.leads);
        if (batch.leads.length < 500) break;
    }
    const headers = ['ID', 'Name', 'Company', 'Phone', 'Email', 'Location', 'Project Type', 'Budget', 'Source', 'Priority', 'Stage', 'Owner', 'Next Follow-up', 'Requirement', 'Created'];
    const body = rows.slice(0, EXPORT_CAP).map((l) => [
        l.id, l.name, l.company, l.phone, l.email, l.location, l.project_type, l.budget, l.source, l.priority,
        STAGE_LABELS[l.stage] ?? l.stage, l.owner_name ?? '', l.next_follow_up_at ? new Date(l.next_follow_up_at).toISOString() : '', l.requirement, l.created_at ? new Date(l.created_at).toISOString() : '',
    ]);
    return { csv: toCsv(headers, body), count: body.length, truncated: rows.length >= EXPORT_CAP };
}

/* -------------------------------- import -------------------------------- */

const norm = (s) => s.toLowerCase().replace(/[^a-z]/g, '');
const HEADER_LOOKUP = Object.fromEntries(COLUMNS.map((c) => [norm(c.header), c.key]));

export function mapHeaders(headerRow) {
    const map = headerRow.map((h) => HEADER_LOOKUP[norm(h)] ?? null);
    if (!map.includes('name')) throw new HttpError(400, 'The CSV needs a "Name" column. Download the template to see the supported columns.');
    if (!map.includes('phone') && !map.includes('email')) throw new HttpError(400, 'The CSV needs a "Phone" or "Email" column.');
    return map;
}

/** Parses and validates every row. Pure apart from reading existing leads to detect duplicates. */
export async function analyse(csvText, db = pool) {
    if (typeof csvText !== 'string' || !csvText.trim()) throw new HttpError(400, 'Choose a CSV file with at least one lead');
    if (Buffer.byteLength(csvText) > MAX_IMPORT_BYTES) throw new HttpError(413, 'The CSV is larger than 5 MB');
    const table = parseCsv(csvText);
    if (table.length < 2) throw new HttpError(400, 'The CSV has no lead rows under the header');
    if (table.length - 1 > MAX_IMPORT_ROWS) throw new HttpError(400, `The CSV has more than ${MAX_IMPORT_ROWS} rows. Split it into smaller files.`);
    const map = mapHeaders(table[0]);
    const unknown = table[0].filter((_, i) => map[i] === null && table[0][i].trim()).map((h) => h.trim());

    const seenPhone = new Map();
    const seenEmail = new Map();
    const rows = [];
    for (let i = 1; i < table.length; i += 1) {
        const line = i + 1;
        const raw = {};
        table[i].forEach((cell, c) => { if (map[c]) raw[map[c]] = unprefix(cell.trim()); });
        const result = { line, status: 'valid', errors: [], values: null, duplicate_of: null };
        try {
            const values = {};
            for (const column of COLUMNS) {
                const text = raw[column.key];
                if (column.key === 'source' || column.key === 'priority') {
                    values[column.key] = FIELD_PARSERS[column.key](text ? text : column.key === 'source' ? 'Walk-in' : 'Medium');
                } else values[column.key] = FIELD_PARSERS[column.key](text === '' ? undefined : text);
            }
            values.owner_id = null;
            if (!values.phone && !values.email) throw new Error('Phone or Email is required');
            result.values = values;
        } catch (error) {
            result.status = 'invalid';
            result.errors.push(error.message);
        }
        if (result.values) {
            const digits = result.values.phone ? result.values.phone.replace(/\D/g, '') : '';
            const email = result.values.email ? result.values.email.toLowerCase() : '';
            const earlier = (digits.length >= 7 && seenPhone.get(digits)) || (email && seenEmail.get(email));
            if (earlier) { result.status = 'duplicate'; result.duplicate_of = `row ${earlier} in this file`; }
            else {
                const existing = await findPossibleDuplicates(db, { phone: result.values.phone, email: result.values.email, excludeId: 0 });
                if (existing.length) { result.status = 'duplicate'; result.duplicate_of = `existing lead #${existing[0].id} (${existing[0].name})`; }
            }
            if (digits.length >= 7) seenPhone.set(digits, seenPhone.get(digits) ?? line);
            if (email) seenEmail.set(email, seenEmail.get(email) ?? line);
        }
        rows.push(result);
    }
    return { rows, unknown_columns: unknown };
}

const summarise = (rows) => ({
    total: rows.length,
    valid: rows.filter((r) => r.status === 'valid').length,
    duplicates: rows.filter((r) => r.status === 'duplicate').length,
    invalid: rows.filter((r) => r.status === 'invalid').length,
});

const publicRow = (r) => ({ line: r.line, status: r.status, name: r.values?.name ?? null, phone: r.values?.phone ?? null, email: r.values?.email ?? null, errors: r.errors, duplicate_of: r.duplicate_of });

export async function preview(csvText) {
    const { rows, unknown_columns } = await analyse(csvText);
    return { dry_run: true, summary: summarise(rows), unknown_columns, rows: rows.slice(0, 200).map(publicRow), rows_shown: Math.min(rows.length, 200) };
}

/** Inserts the valid, non-duplicate rows in one transaction. Duplicate and invalid rows are reported, never written or merged. */
export async function commit(csvText, user) {
    const { rows, unknown_columns } = await analyse(csvText);
    const importable = rows.filter((r) => r.status === 'valid');
    const actor = { id: user.id, name: user.name };
    await withTransaction(async (client) => {
        for (const r of importable) {
            const v = r.values;
            const { rows: created } = await client.query(
                `INSERT INTO leads (name, company, phone, email, location, project_type, budget, source, priority, owner_id, requirement, stage, created_by, updated_by, created_at, updated_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,$10,'new',$11,$11, clock_timestamp(), clock_timestamp()) RETURNING id`,
                [v.name, v.company, v.phone, v.email, v.location, v.project_type, v.budget, v.source, v.priority, v.requirement, actor.id]);
            r.lead_id = created[0].id;
            await insertActivity(client, {
                leadId: created[0].id, eventType: EVENT_TYPES.CREATED, title: 'Lead created', notes: `Lead created · imported from CSV · source ${v.source}`,
                next: LEAD_STAGES.NEW, metadata: { source: v.source, import: true }, actor,
            });
        }
    });
    await authModel.recordAudit(pool, { event: 'lead_import', actorId: user.id, detail: { imported: importable.length, skipped: rows.length - importable.length } });
    return { dry_run: false, summary: { ...summarise(rows), imported: importable.length }, unknown_columns, rows: rows.filter((r) => r.status !== 'valid').slice(0, 200).map(publicRow) };
}
