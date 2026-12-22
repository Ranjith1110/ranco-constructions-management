// CSV import/export for BOQ templates. Documented columns (header row required, case-insensitive):
//   group, scope, item_code, description, unit, quantity, selling_rate, cost_rate, specification, work_type, covers_codes
// Required: group, scope, description, unit. Rows are grouped by (group, scope) in file order. Nothing is saved by this module.

export const CSV_COLUMNS = ['group', 'scope', 'item_code', 'description', 'unit', 'quantity', 'selling_rate', 'cost_rate', 'specification', 'work_type', 'covers_codes'];
const MAX_ROWS = 1000;

/** RFC 4180 style parser: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text) {
    const rows = []; let row = []; let field = ''; let quoted = false;
    const src = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < src.length; i += 1) {
        const ch = src[i];
        if (quoted) {
            if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i += 1; } else quoted = false; } else field += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i += 1; row.push(field); field = ''; if (row.some((c) => c.trim() !== '')) rows.push(row); row = []; }
        else field += ch;
    }
    if (quoted) throw new Error('A quoted field is not closed');
    row.push(field); if (row.some((c) => c.trim() !== '')) rows.push(row);
    return rows;
}

const WORK = ['supply', 'install', 'supply_install', 'service'];

export function parseTemplateCsv(text, { unitOf }) {
    const errors = [];
    let rows;
    try { rows = parseCsv(text); } catch (e) { return { errors: [{ row: null, message: e.message }], data: null }; }
    if (rows.length < 2) return { errors: [{ row: null, message: 'The file needs a header row and at least one item row' }], data: null };
    const header = rows[0].map((h) => h.trim().toLowerCase());
    const idx = Object.fromEntries(CSV_COLUMNS.map((c) => [c, header.indexOf(c)]));
    for (const req of ['group', 'scope', 'description', 'unit']) if (idx[req] < 0) errors.push({ row: 1, message: `Missing required column "${req}"` });
    const unknown = header.filter((h) => h && !CSV_COLUMNS.includes(h));
    if (unknown.length) errors.push({ row: 1, message: `Unknown column${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}` });
    if (errors.length) return { errors, data: null };
    if (rows.length - 1 > MAX_ROWS) return { errors: [{ row: null, message: `At most ${MAX_ROWS} item rows can be imported` }], data: null };
    const groups = new Map(); const codes = new Map(); const seenItems = new Set();
    const cell = (r, c) => (idx[c] >= 0 ? (r[idx[c]] ?? '').trim() : '');
    rows.slice(1).forEach((r, n) => {
        const line = n + 2; const bad = (m) => errors.push({ row: line, message: m });
        if (r.length > header.length) return bad('The row has more columns than the header');
        const g = cell(r, 'group'); const s = cell(r, 'scope'); const d = cell(r, 'description');
        if (!g) bad('Group is required'); if (!s) bad('Scope is required'); if (!d) bad('Description is required');
        let unit; try { unit = unitOf(cell(r, 'unit')); } catch (e) { bad(e.message); }
        const nums = {};
        for (const k of ['quantity', 'selling_rate', 'cost_rate']) {
            const t = cell(r, k).replace(/,/g, '');
            if (t === '') { nums[k] = 0; continue; }
            const x = Number(t);
            if (!Number.isFinite(x) || x < 0) bad(`${k.replace('_', ' ')} must be a non-negative number`); else nums[k] = x;
        }
        const code = cell(r, 'item_code');
        if (code) { const key = code.toLowerCase(); if (codes.has(key)) bad(`Item code ${code} is repeated (first used on row ${codes.get(key)})`); else codes.set(key, line); }
        const work = cell(r, 'work_type').toLowerCase();
        if (work && !WORK.includes(work)) bad(`work_type must be one of: ${WORK.join(', ')}`);
        const dupKey = `${g.toLowerCase()}|${s.toLowerCase()}|${d.toLowerCase()}`;
        if (!code && seenItems.has(dupKey)) bad(`Duplicate item "${d}" in ${g} › ${s}`); seenItems.add(dupKey);
        if (!g || !s || !d || !unit) return;
        if (!groups.has(g)) groups.set(g, new Map());
        const scopes = groups.get(g);
        if (!scopes.has(s)) scopes.set(s, []);
        scopes.get(s).push({ item_code: code || undefined, description: d, unit, ...nums, specification: cell(r, 'specification') || undefined, work_type: work || undefined, covers_codes: cell(r, 'covers_codes') || undefined });
    });
    if (errors.length) return { errors, data: null };
    return { errors: [], data: { groups: [...groups].map(([name, sc]) => ({ name, scopes: [...sc].map(([title, items]) => ({ title, items })) })) } };
}

const esc = (x) => { const t = x === undefined || x === null ? '' : String(x); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
export function templateToCsv(data, { withCost = true } = {}) {
    const out = [CSV_COLUMNS.join(',')];
    for (const g of data.groups) for (const s of g.scopes) for (const i of s.items) {
        out.push([g.name, s.title, i.item_code, i.description, i.unit, i.quantity, i.selling_rate, withCost ? i.cost_rate : '', i.specification, i.work_type, i.covers_codes].map(esc).join(','));
    }
    return `${out.join('\r\n')}\r\n`;
}
