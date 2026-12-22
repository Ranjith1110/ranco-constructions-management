import { fromPaise, lineAmountPaise, percentOfPaise } from '../utils/money.js';

// Server-authoritative BOQ arithmetic, in whole paise (no floating point drift).
//   Selling Amount = Quantity x Selling Rate       Cost Amount = Quantity x Cost Rate
//   Quoted Total   = sum of selling amounts (BEFORE tax)      Cost Budget = sum of cost amounts
//   Estimated Margin = Quoted Total - Cost Budget             Margin % = Margin / Quoted Total x 100   (margin on sales, NOT markup; 0 when Quoted is 0)
//   Tax is per item on its selling amount; Grand Total = Quoted Total + Tax. Margins are always PRE-TAX.
export const UNITS = Object.freeze(['Nos', 'Sqft', 'Sqm', 'Rft', 'Rmt', 'Cft', 'Cum', 'Kg', 'Ton', 'Bag', 'Ltr', 'Hour', 'Day', 'Month', 'Lot', 'Set', 'LS', 'Drawing', 'Visit', 'Service']);

export function priceItem(item) {
    const selling = lineAmountPaise(item.quantity, item.selling_rate);
    const cost = lineAmountPaise(item.quantity, item.cost_rate);
    return { selling, cost, tax: percentOfPaise(selling, item.tax_rate) };
}

const empty = () => ({ selling: 0, cost: 0, tax: 0, items: 0 });
const add = (t, p) => { t.selling += p.selling; t.cost += p.cost; t.tax += p.tax; t.items += 1; };

/** Margin figures from paise sums; margin_pct is rounded to 2 decimals and is 0 when nothing is quoted. */
export function figures(t, { withCost = true } = {}) {
    const out = { quoted_total: fromPaise(t.selling), tax_total: fromPaise(t.tax), grand_total: fromPaise(t.selling + t.tax), item_count: t.items };
    if (!withCost) return out;
    const margin = t.selling - t.cost;
    return { ...out, cost_budget: fromPaise(t.cost), estimated_margin: fromPaise(margin), margin_pct: t.selling > 0 ? Math.round((margin / t.selling) * 10000) / 100 : 0 };
}

/** Builds the nested tree with item, scope, group and overall totals. Internal cost fields are dropped unless withCost. */
export function buildTree({ groups, scopes, items }, { withCost = true } = {}) {
    const total = empty();
    const byScope = new Map();
    for (const it of items) {
        const p = priceItem(it);
        add(total, p);
        const row = { ...it, selling_amount: fromPaise(p.selling), tax_amount: fromPaise(p.tax) };
        if (withCost) row.cost_amount = fromPaise(p.cost); else { delete row.cost_rate; delete row.baseline_cost_rate; delete row.needs_cost; }
        if (!byScope.has(it.scope_id)) byScope.set(it.scope_id, { rows: [], t: empty() });
        const b = byScope.get(it.scope_id);
        b.rows.push(row);
        add(b.t, p);
    }
    const tree = groups.map((g) => {
        const gt = empty();
        const gScopes = scopes.filter((s) => s.group_id === g.id).map((s) => {
            const b = byScope.get(s.id) ?? { rows: [], t: empty() };
            gt.selling += b.t.selling; gt.cost += b.t.cost; gt.tax += b.t.tax; gt.items += b.t.items;
            return { ...s, items: b.rows, totals: figures(b.t, { withCost }) };
        });
        return { ...g, scopes: gScopes, totals: figures(gt, { withCost }) };
    });
    return { groups: tree, totals: { ...figures(total, { withCost }), scope_count: scopes.length } };
}

export const WORK_TYPES = Object.freeze(['supply', 'install', 'supply_install', 'service']);

/** Pricing completeness from saved item flags. A missing cost rate is "needs pricing", never a confirmed zero cost. */
export function pricingOf(items, { withCost = true } = {}) {
    const p = { total_items: items.length, fully_priced: 0, needs_pricing: 0, missing_quantity: 0, missing_selling_rate: 0, missing_cost_rate: 0 };
    for (const it of items) {
        const mq = Boolean(it.needs_quantity); const ms = Boolean(it.needs_selling); const mc = Boolean(it.needs_cost);
        if (mq) p.missing_quantity += 1;
        if (ms) p.missing_selling_rate += 1;
        if (mc) p.missing_cost_rate += 1;
        if (mq || ms || mc) p.needs_pricing += 1; else p.fully_priced += 1;
    }
    p.completeness_pct = p.total_items ? Math.floor((p.fully_priced / p.total_items) * 100) : 0;
    if (!withCost) delete p.missing_cost_rate;
    return p;
}
