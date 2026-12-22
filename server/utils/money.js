// Exact money arithmetic. Everything is done in whole paise with BigInt so no floating-point drift can enter a total, and every
// rounding is "half up" on the paise. Used for quotations, purchase orders and BOQ amounts.

const big = (n) => BigInt(Math.round(Number(n)));
const roundDiv = (numerator, denominator) => (numerator * 2n + denominator) / (denominator * 2n); // half up for non-negative values

export const toPaise = (value) => Number(big(Number(value) * 100));
export const fromPaise = (p) => Number(p) / 100;

/** quantity (up to 3 decimals) x price, in paise. */
export function lineAmountPaise(quantity, unitPrice) {
    return Number(roundDiv(big(Number(quantity) * 1000) * big(Number(unitPrice) * 100), 1000n));
}

/** percentage (up to 2 decimals) of an amount in paise. */
export function percentOfPaise(amountPaise, percent) {
    return Number(roundDiv(big(amountPaise) * big(Number(percent) * 100), 10000n));
}

/** One priced line: gross, discount, tax and total (all in paise). Tax applies after the line discount. */
export function priceLine({ quantity, unit_price: unitPrice, discount_pct: discountPct = 0, tax_rate: taxRate = 0 }) {
    const gross = lineAmountPaise(quantity, unitPrice);
    const discount = percentOfPaise(gross, discountPct);
    const taxable = gross - discount;
    const tax = percentOfPaise(taxable, taxRate);
    return { gross, discount, tax, total: taxable + tax };
}

/** Totals of priced lines, in rupees, shaped for the NUMERIC(14,2) columns (grand = subtotal - discount + tax). */
export function totalsOf(lines) {
    const sum = (key) => lines.reduce((n, l) => n + l[key], 0);
    const subtotal = sum('gross');
    const discount = sum('discount');
    const tax = sum('tax');
    return { subtotal: fromPaise(subtotal), discount_total: fromPaise(discount), tax_total: fromPaise(tax), grand_total: fromPaise(subtotal - discount + tax) };
}
