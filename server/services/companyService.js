import pool from '../config/db.js';
import { CALLING_CODE_VALUES } from '../config/companyConfig.js';
import { HttpError } from '../utils/httpError.js';
import { discardFiles, openFile, resolveKey, saveCompanyLogo } from '../utils/fileStorage.js';
import { inspectLogo, prepareLogoForPdf } from '../utils/logoImage.js';
import { withTransaction } from '../utils/transaction.js';
import { canApprove, canViewFinance } from './projectAccess.js';
import { FIELD_PARSERS } from './leadService.js';
import * as v from './projectValidation.js';
import * as authModel from '../models/authModel.js';

// The single company profile (company_settings, one row). Invoices, quotations, purchase orders and reports all read it
// through getCompany(); issued documents keep the snapshot taken at issue, so editing the profile never rewrites them.
// Nothing is invented: every field starts empty. Office and project-site geofences live in services/locationService.js.
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const COLUMNS = ['company_name', 'legal_name', 'address', 'city', 'state', 'postal_code', 'country', 'phone_country_code', 'gstin', 'phone', 'email', 'website', 'payment_instructions', 'authorized_signatory', 'invoice_notes'];
const LIMITS = { company_name: 200, legal_name: 200, address: 1000, city: 100, state: 100, postal_code: 12, country: 100, phone_country_code: 5, gstin: 15, phone: 30, email: 150, website: 150, payment_instructions: 2000, authorized_signatory: 150, invoice_notes: 2000 };
const RECORD_SQL = `SELECT company_name, legal_name, address, city, state, postal_code, country, phone_country_code, gstin, phone, email, website, payment_instructions, authorized_signatory, invoice_notes,
    gst_rates::float8[] AS gst_rates, (logo_key IS NOT NULL) AS has_logo, logo_updated_at, version, updated_at FROM company_settings WHERE id = 1`;

/** The profile exactly as stored: what the settings screen edits. */
export async function getCompanyRecord(db = pool) {
  return (await db.query(RECORD_SQL)).rows[0];
}

const joinPhone = (code, phone) => (phone ? [code, phone].filter(Boolean).join(' ') : phone);

/**
 * The profile as documents print it: the legal name (falling back to the company name) and the full phone number with its
 * country code. This is also what gets snapshotted when an invoice or purchase order is issued, plus the logo reference,
 * so a reprint of an issued document keeps the logo it was issued with (logo files are never deleted).
 */
export async function getCompany(db = pool) {
  const { rows } = await db.query('SELECT company_name, legal_name, address, city, state, postal_code, country, phone_country_code, gstin, phone, email, website, payment_instructions, authorized_signatory, invoice_notes, gst_rates::float8[] AS gst_rates, logo_key, logo_mime, updated_at FROM company_settings WHERE id = 1');
  const row = rows[0];
  if (!row) return row;
  const { phone_country_code: code, ...rest } = row;
  return { ...rest, legal_name: row.legal_name ?? row.company_name, phone: joinPhone(code, row.phone) };
}

const logoCache = new Map();
/** The logo prepared for a PDF, or null when the company has none (or the file is unavailable). Never throws. */
export async function companyLogoForPdf(company) {
  const key = company?.logo_key;
  if (!key) return null;
  try {
    if (!logoCache.has(key)) {
      const { stream } = await openFile(key);
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      logoCache.set(key, prepareLogoForPdf(Buffer.concat(chunks), company.logo_mime));
      if (logoCache.size > 8) logoCache.delete(logoCache.keys().next().value);
    }
    return logoCache.get(key);
  } catch {
    return null;
  }
}

export async function read(user) {
  if (!canViewFinance(user)) throw new HttpError(403, 'You do not have permission to view company settings');
  return { company: await getCompanyRecord(), can_edit: canApprove(user), calling_codes: CALLING_CODE_VALUES };
}

function parseWebsite(value) {
  const raw = v.text(value, 'Website', { max: LIMITS.website });
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url;
  try { url = new URL(withScheme); } catch { throw new HttpError(400, 'Enter a valid website address, e.g. https://example.com'); }
  if (!['http:', 'https:'].includes(url.protocol) || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(url.hostname)) throw new HttpError(400, 'Enter a valid website address, e.g. https://example.com');
  return withScheme;
}

export async function update(actor, body, ip) {
  if (!canApprove(actor)) throw new HttpError(403, 'Only an admin can change company settings');
  v.requireBody(body);
  const expectedVersion = v.version(body);
  const out = {};
  for (const key of COLUMNS) if (body[key] !== undefined) out[key] = v.text(body[key], key, { max: LIMITS[key] });
  if (body.company_name !== undefined && !out.company_name) throw new HttpError(400, 'Company name is required');
  if (out.gstin) {
    out.gstin = out.gstin.toUpperCase().replace(/\s+/g, '');
    if (!GSTIN.test(out.gstin)) throw new HttpError(400, 'GSTIN format is not valid (15 characters, e.g. 22AAAAA0000A1Z5). The number is not verified with the GST portal.');
  }
  if (out.email) out.email = FIELD_PARSERS.email(out.email);
  if (body.website !== undefined) out.website = parseWebsite(body.website);
  if (out.phone) out.phone = FIELD_PARSERS.phone(out.phone);
  if (out.phone_country_code && !CALLING_CODE_VALUES.includes(out.phone_country_code)) throw new HttpError(400, `Country calling code must be one of: ${CALLING_CODE_VALUES.join(', ')}`);
  const sets = [];
  const params = [actor.id];
  for (const [key, value] of Object.entries(out)) { params.push(value); sets.push(`${key} = $${params.length}`); }
  if (body.gst_rates !== undefined) {
    const rates = Array.isArray(body.gst_rates) ? body.gst_rates.map(Number) : [];
    if (!rates.length || rates.length > 12 || rates.some((r) => !Number.isFinite(r) || r <= 0 || r > 100 || Math.round(r * 100) / 100 !== r)) throw new HttpError(400, 'GST rates must be 1-12 percentages between 0 and 100');
    params.push([...new Set(rates)].sort((a, b) => a - b)); sets.push(`gst_rates = $${params.length}::numeric[]`);
  }
  if (sets.length) {
    await withTransaction(async (db) => {
      const previous = (await db.query('SELECT * FROM company_settings WHERE id = 1 FOR UPDATE')).rows[0] ?? {};
      if (expectedVersion !== undefined && previous.version !== expectedVersion) throw v.stale();
      const changed = Object.keys(out).filter((k) => (previous[k] ?? null) !== (out[k] ?? null));
      const ratesChanged = body.gst_rates !== undefined && JSON.stringify((previous.gst_rates ?? []).map(Number)) !== JSON.stringify([...new Set(body.gst_rates.map(Number))].sort((a, b) => a - b));
      if (!changed.length && !ratesChanged) return; // nothing really changed: no write, no audit event
      await db.query(`UPDATE company_settings SET ${sets.join(', ')}, version = version + 1, updated_by = $1, updated_at = clock_timestamp() WHERE id = 1`, params);
      const fields = [...changed, ...(ratesChanged ? ['gst_rates'] : [])];
      await authModel.recordAudit(db, { event: 'company_settings_updated', actorId: actor.id, detail: { fields }, ip, before: Object.fromEntries(changed.map((k) => [k, previous[k]])), after: Object.fromEntries(changed.map((k) => [k, out[k]])) });
    });
  }
  return { company: await getCompanyRecord(), can_edit: true, calling_codes: CALLING_CODE_VALUES };
}

// ---- logo ------------------------------------------------------------------------------------------------------

export async function uploadLogo(actor, file, ip) {
  if (!canApprove(actor)) throw new HttpError(403, 'Only an admin can change the company logo');
  const info = inspectLogo(file);
  const key = await saveCompanyLogo(file.buffer, info.ext);
  try {
    await withTransaction(async (db) => {
      const previous = (await db.query('SELECT logo_key FROM company_settings WHERE id = 1 FOR UPDATE')).rows[0];
      await db.query('UPDATE company_settings SET logo_key = $2, logo_mime = $3, logo_updated_at = clock_timestamp(), version = version + 1, updated_by = $1, updated_at = clock_timestamp() WHERE id = 1', [actor.id, key, info.mime]);
      await authModel.recordAudit(db, { event: previous.logo_key ? 'company_logo_replaced' : 'company_logo_uploaded', actorId: actor.id, detail: { format: info.ext, width: info.width, height: info.height }, ip });
    });
  } catch (error) {
    await discardFiles([key]);
    throw error;
  }
  return { company: await getCompanyRecord() };
}

export async function removeLogo(actor, ip) {
  if (!canApprove(actor)) throw new HttpError(403, 'Only an admin can change the company logo');
  await withTransaction(async (db) => {
    const previous = (await db.query('SELECT logo_key FROM company_settings WHERE id = 1 FOR UPDATE')).rows[0];
    if (!previous.logo_key) return; // nothing to remove: no audit event
    // The file itself is kept: invoices and purchase orders issued with this logo still print it.
    await db.query('UPDATE company_settings SET logo_key = NULL, logo_mime = NULL, logo_updated_at = clock_timestamp(), version = version + 1, updated_by = $1, updated_at = clock_timestamp() WHERE id = 1', [actor.id]);
    await authModel.recordAudit(db, { event: 'company_logo_removed', actorId: actor.id, detail: {}, ip });
  });
  return { company: await getCompanyRecord() };
}

/** The current logo for the settings preview. Any signed-in staff member who may view company settings. */
export async function openLogo(user) {
  if (!canViewFinance(user)) throw new HttpError(403, 'You do not have permission to view company settings');
  const row = (await pool.query('SELECT logo_key, logo_mime FROM company_settings WHERE id = 1')).rows[0];
  if (!row?.logo_key) throw new HttpError(404, 'No company logo has been uploaded');
  resolveKey(row.logo_key);
  return { ...(await openFile(row.logo_key)), mime: row.logo_mime };
}
