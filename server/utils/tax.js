// GST arithmetic in integer paise (no floating-point drift). Rounding policy: half-up to the paisa, applied once.
// taxable + gst === gross always holds because gst is derived as the difference (inclusive) or added (exclusive).
import { HttpError } from './httpError.js';

export const TAX_TREATMENTS = Object.freeze(['non_gst', 'gst', 'exempt', 'zero_rated']);
const toPaise = (value) => Math.round(Number(value) * 100);

export function parseRate(treatment, rate) {
  if (!TAX_TREATMENTS.includes(treatment)) throw new HttpError(400, 'Tax treatment is not valid');
  if (treatment !== 'gst') return 0;
  const n = Number(rate);
  if (!Number.isFinite(n) || n <= 0 || n > 100) throw new HttpError(400, 'GST rate must be greater than 0 and at most 100');
  if (Math.round(n * 100) / 100 !== n) throw new HttpError(400, 'GST rate can have at most two decimals');
  return n;
}

/** Entered amount INCLUDES GST: taxable = gross / (1 + rate/100). */
export function fromGross(grossPaise, rate) {
  const taxable = rate === 0 ? grossPaise : Math.round((grossPaise * 10000) / (10000 + Math.round(rate * 100)));
  return { taxable, gst: grossPaise - taxable, gross: grossPaise };
}

/** Entered amount EXCLUDES GST: gst = taxable x rate / 100. */
export function fromTaxable(taxablePaise, rate) {
  const gst = Math.round((taxablePaise * Math.round(rate * 100)) / 10000);
  return { taxable: taxablePaise, gst, gross: taxablePaise + gst };
}

export function compute({ mode = 'inclusive', amount, treatment = 'non_gst', rate = 0 }) {
  const r = parseRate(treatment, rate);
  const p = toPaise(amount);
  if (!(p > 0)) throw new HttpError(400, 'Amount must be greater than zero');
  const parts = mode === 'exclusive' ? fromTaxable(p, r) : fromGross(p, r);
  return { treatment, rate: r, taxable: parts.taxable / 100, gst: parts.gst / 100, gross: parts.gross / 100, paise: parts };
}

/** CGST+SGST (same state) or IGST (different states) only when both states are known; otherwise no split is claimed. */
export function splitGst(gstAmount, companyState, placeOfSupply) {
  const a = String(companyState ?? '').trim().toLowerCase();
  const b = String(placeOfSupply ?? '').trim().toLowerCase();
  if (!a || !b || !(gstAmount > 0)) return null;
  const p = toPaise(gstAmount);
  if (a === b) { const half = Math.floor(p / 2); return { type: 'CGST_SGST', cgst: half / 100, sgst: (p - half) / 100 }; }
  return { type: 'IGST', igst: p / 100 };
}
