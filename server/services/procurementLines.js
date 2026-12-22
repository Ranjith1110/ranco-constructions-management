import { HttpError } from '../utils/httpError.js';
import { fromPaise, priceLine, totalsOf } from '../utils/money.js';
import * as v from './projectValidation.js';

// Validates and prices repeatable line items for quotations. The SERVER is the only authority for amounts: any total sent by
// the browser is ignored. A line may name a catalog product; missing description, unit or price then come from the catalog
// (editable per line), and the values are COPIED onto the line so later catalog changes never alter the quotation.
export const MAX_LINES = 200;

export async function buildLines(db, rawLines) {
    if (!Array.isArray(rawLines) || rawLines.length === 0) throw new HttpError(400, 'Add at least one line item');
    if (rawLines.length > MAX_LINES) throw new HttpError(400, `A quotation can have at most ${MAX_LINES} lines`);
    const products = new Map();
    const wanted = [...new Set(rawLines.map((l) => l?.product_id).filter((x) => x !== undefined && x !== null && x !== ''))].map((x) => v.id(Number(x), 'Product'));
    if (wanted.length) for (const r of (await db.query('SELECT id, name, unit, default_price, status FROM products WHERE id = ANY($1::int[])', [wanted])).rows) products.set(r.id, r);
    const lines = rawLines.map((raw, i) => {
        if (!raw || typeof raw !== 'object') throw new HttpError(400, `Line ${i + 1} is not valid`);
        const n = i + 1;
        const product = raw.product_id ? products.get(Number(raw.product_id)) : null;
        if (raw.product_id && !product) throw new HttpError(400, `Line ${n}: product not found`);
        const description = v.text(raw.description ?? product?.name, `Line ${n} description`, { max: 500, required: true });
        const unit = v.text(raw.unit ?? product?.unit, `Line ${n} unit`, { max: 30, required: true });
        const quantity = Number(raw.quantity);
        if (!Number.isFinite(quantity) || !(quantity > 0) || quantity > 999999999 || Math.round(quantity * 1000) / 1000 !== quantity) throw new HttpError(400, `Line ${n}: quantity must be greater than zero (up to 3 decimals)`);
        const unitPrice = raw.unit_price === undefined || raw.unit_price === '' ? (product ? Number(product.default_price) : NaN) : v.money(raw.unit_price, `Line ${n} unit price`);
        if (!Number.isFinite(unitPrice)) throw new HttpError(400, `Line ${n}: unit price is required`);
        const discount = raw.discount_pct === undefined || raw.discount_pct === '' ? 0 : v.percent(raw.discount_pct, `Line ${n} discount`);
        const tax = raw.tax_rate === undefined || raw.tax_rate === '' ? 0 : v.percent(raw.tax_rate, `Line ${n} tax rate`);
        const priced = priceLine({ quantity, unit_price: unitPrice, discount_pct: discount, tax_rate: tax });
        return { line_no: n, product_id: product?.id ?? null, description, unit, quantity, unit_price: unitPrice, discount_pct: discount, tax_rate: tax, ...priced };
    });
    return { lines, totals: totalsOf(lines) };
}

/** Column values for an INSERT into quotation_items / purchase_order_items. */
export const lineColumns = (l) => [l.line_no, l.product_id, l.description, l.unit, l.quantity, l.unit_price, l.discount_pct, l.tax_rate, fromPaise(l.gross), fromPaise(l.discount), fromPaise(l.tax), fromPaise(l.total)];
