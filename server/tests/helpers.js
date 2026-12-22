import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import request from 'supertest';
import app from '../app.js';
import pool from '../config/db.js';
import { initSchema } from '../models/initSchema.js';

/** Real PostgreSQL integration tests run only when the dedicated *_test database is reachable. */
export const databaseAvailable = await pool.query('SELECT 1').then(
  () => true,
  () => false
);
export const SKIP_NO_DATABASE = databaseAvailable ? false : 'PostgreSQL test database not reachable (configure server/.env.test)';

if (databaseAvailable) await initSchema();

// Per-process prefix: test files run in parallel against one database and must not clean up each other's rows.
const PREFIX = `ztest${process.pid}`;
let counter = 0;
export const uniqueEmail = (label = 'user') => `${PREFIX}-${label}-${(counter += 1)}@example.test`;

/** Inserts a user directly (bypasses the API) and returns { id, email, password, token }. */
export async function createUser({ role = 'site_engineer', password = 'Passw0rd!123', mustChangePassword = false } = {}) {
  const email = uniqueEmail(role);
  const hash = await bcrypt.hash(password, 4);
  const { rows } = await pool.query(
    'INSERT INTO users (name, email, password_hash, role, must_change_password) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [`${PREFIX} ${role}`, email, hash, role, mustChangePassword]
  );
  const login = await request(app).post('/api/auth/login').send({ email, password });
  return { id: rows[0].id, email, password, role, token: login.body.token };
}

export const bearer = (user) => ({ Authorization: `Bearer ${user.token}` });

/** Signs in like the browser does and returns the cookie plus the CSRF token the web app would hold in memory. */
export async function cookieLogin(user, password = user.password) {
  const res = await request(app).post('/api/auth/login').send({ email: user.email, password });
  const raw = (res.headers['set-cookie'] ?? []).find((line) => line.startsWith('cms_session='));
  return { res, raw, cookie: raw ? raw.split(';')[0] : null, csrf: res.body.csrfToken };
}

let projectAdmin;
let clientCounter = 0;

/** Inserts a client row directly and returns { id, name } (the clients table is not managed by an API yet). */
export async function createClient(label = 'client') {
  const name = `${PREFIX} ${label} ${(clientCounter += 1)}`;
  const { rows } = await pool.query('INSERT INTO clients (name, company) VALUES ($1, $2) RETURNING id', [name, `${name} Pvt Ltd`]);
  return { id: rows[0].id, name };
}

/** Creates a project through the API as an admin (the `user` argument is kept for older callers) with a fresh client. */
export async function createProject(user, overrides = {}) {
  projectAdmin ??= await createUser({ role: 'admin' });
  const client = overrides.client_id ? null : await createClient();
  const res = await request(app)
    .post('/api/projects')
    .set(bearer(projectAdmin))
    .send({ name: `${PREFIX} project`, client_id: client?.id, ...overrides });
  if (res.status !== 201) throw new Error(`project creation failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.project;
}

/** Removes only rows created by these tests. */
export async function cleanup() {
  fs.rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });
  if (!databaseAvailable) return;
  const mine = `SELECT id FROM projects WHERE name LIKE '${PREFIX}%'`;
  // Inventory rows (movements are append-only, so the guard trigger is disabled only inside this cleanup transaction).
  {
    const U = PREFIX.toUpperCase();
    const tu = `SELECT id FROM users WHERE email LIKE '${PREFIX}-%@example.test'`;
    const tm = `SELECT id FROM materials WHERE code LIKE '${U}-%'`;
    const tl = `SELECT id FROM inventory_locations WHERE code LIKE '${U}-%' OR project_id IN (${mine})`;
    const iss = `SELECT id FROM inventory_issues WHERE requested_by IN (${tu}) OR project_id IN (${mine}) OR location_id IN (${tl})`;
    const trf = `SELECT id FROM inventory_transfers WHERE requested_by IN (${tu}) OR from_location_id IN (${tl}) OR to_location_id IN (${tl})`;
    const rcp = `SELECT id FROM goods_receipts WHERE received_by IN (${tu}) OR location_id IN (${tl})`;
    const ret = `SELECT id FROM inventory_returns WHERE returned_by IN (${tu}) OR issue_id IN (${iss})`;
    const adj = `SELECT id FROM inventory_adjustments WHERE adjusted_by IN (${tu}) OR location_id IN (${tl}) OR material_id IN (${tm})`;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('ALTER TABLE stock_movements DISABLE TRIGGER stock_movements_no_change');
      await client.query(`DELETE FROM stock_movements WHERE actor_id IN (${tu}) OR material_id IN (${tm}) OR project_id IN (${mine}) OR from_location_id IN (${tl}) OR to_location_id IN (${tl})`);
      await client.query('ALTER TABLE stock_movements ENABLE TRIGGER stock_movements_no_change');
      await client.query(`DELETE FROM inventory_request_events WHERE actor_id IN (${tu}) OR (request_type = 'issue' AND request_id IN (${iss})) OR (request_type = 'transfer' AND request_id IN (${trf}))`);
      await client.query(`DELETE FROM inventory_return_items WHERE return_id IN (${ret})`);
      await client.query(`DELETE FROM inventory_returns WHERE id IN (${ret})`);
      await client.query(`DELETE FROM inventory_issue_items WHERE issue_id IN (${iss}) OR material_id IN (${tm})`);
      await client.query(`DELETE FROM inventory_issues WHERE id IN (${iss})`);
      await client.query(`DELETE FROM inventory_transfer_items WHERE transfer_id IN (${trf}) OR material_id IN (${tm})`);
      await client.query(`DELETE FROM inventory_transfers WHERE id IN (${trf})`);
      await client.query(`DELETE FROM inventory_adjustments WHERE id IN (${adj})`);
      await client.query(`DELETE FROM goods_receipt_items WHERE receipt_id IN (${rcp}) OR material_id IN (${tm})`);
      await client.query(`DELETE FROM goods_receipts WHERE id IN (${rcp})`);
      await client.query(`DELETE FROM stock_levels WHERE material_id IN (${tm}) OR location_id IN (${tl})`);
      await client.query(`DELETE FROM inventory_locations WHERE id IN (${tl})`);
      await client.query(`DELETE FROM materials WHERE id IN (${tm}) OR created_by IN (${tu})`);
      await client.query(`DELETE FROM material_categories WHERE name LIKE '${PREFIX}%'`);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }
  // Phase 2 tables hold RESTRICT references to projects/phases, so they go first (children cascade from their parents).
  await pool.query(`UPDATE asset_usage SET posting_id = NULL WHERE project_id IN (${mine})`);
  await pool.query(`UPDATE asset_maintenance SET posting_id = NULL WHERE project_id IN (${mine}) OR asset_id IN (SELECT id FROM assets WHERE name LIKE '${PREFIX}%')`);
  await pool.query(`DELETE FROM asset_maintenance WHERE project_id IN (${mine}) OR asset_id IN (SELECT id FROM assets WHERE name LIKE '${PREFIX}%')`);
  await pool.query(`DELETE FROM asset_usage WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM asset_cost_postings WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM asset_deployments WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM assets WHERE name LIKE '${PREFIX}%'`);
  await pool.query('ALTER TABLE purchase_order_payments DISABLE TRIGGER USER');
  const myEstimates = `SELECT id FROM estimates WHERE project_name LIKE '${PREFIX}%' OR project_id IN (${mine}) OR client_id IN (SELECT id FROM clients WHERE name LIKE '${PREFIX}%')`;
  await pool.query(`DELETE FROM boq_revisions WHERE estimate_id IN (${myEstimates})`);
  await pool.query(`DELETE FROM estimates WHERE id IN (${myEstimates})`);
  await pool.query(`DELETE FROM boq_templates WHERE name LIKE '${PREFIX}%'`);
  await pool.query(`DELETE FROM estimate_categories WHERE name LIKE '${PREFIX}%'`);
  await pool.query(`DELETE FROM purchase_order_payments WHERE purchase_order_id IN (SELECT id FROM purchase_orders WHERE project_id IN (${mine}))`);
  await pool.query('ALTER TABLE purchase_order_payments ENABLE TRIGGER USER');
  await pool.query(`DELETE FROM purchase_order_items WHERE purchase_order_id IN (SELECT id FROM purchase_orders WHERE project_id IN (${mine}))`);
  await pool.query(`DELETE FROM purchase_orders WHERE project_id IN (${mine}) OR vendor_id IN (SELECT id FROM vendors WHERE name LIKE '${PREFIX}%')`);
  await pool.query(`DELETE FROM quotation_items WHERE quotation_id IN (SELECT id FROM quotations WHERE project_id IN (${mine}) OR vendor_id IN (SELECT id FROM vendors WHERE name LIKE '${PREFIX}%'))`);
  await pool.query(`UPDATE bid_packages SET awarded_quotation_id = NULL WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM quotations WHERE project_id IN (${mine}) OR vendor_id IN (SELECT id FROM vendors WHERE name LIKE '${PREFIX}%')`);
  await pool.query(`DELETE FROM bid_package_vendors WHERE bid_package_id IN (SELECT id FROM bid_packages WHERE project_id IN (${mine}))`);
  await pool.query(`DELETE FROM bid_packages WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM products WHERE name LIKE '${PREFIX}%'`);
  await pool.query(`DELETE FROM subcontract_history WHERE subcontract_id IN (SELECT id FROM subcontracts WHERE project_id IN (${mine}))`);
  await pool.query(`DELETE FROM subcontract_payments WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM subcontracts WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM vendors WHERE name LIKE '${PREFIX}%'`);
  await pool.query(`DELETE FROM phase_crew_assignments WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM labour_attendance_history WHERE attendance_id IN (SELECT id FROM labour_attendance WHERE project_id IN (${mine}))`);
  await pool.query(`DELETE FROM labour_attendance WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM labour_payments WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM labour_wage_rates WHERE assignment_id IN (SELECT id FROM project_labour_assignments WHERE project_id IN (${mine}))`);
  await pool.query(`DELETE FROM project_labour_assignments WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM labour_workers WHERE name LIKE '${PREFIX}%'`);
  await pool.query(`DELETE FROM labour_categories WHERE name LIKE '${PREFIX}%'`);
  await pool.query(`DELETE FROM receipt_allocations WHERE invoice_id IN (SELECT id FROM invoices WHERE project_id IN (${mine}))`);
  await pool.query(`DELETE FROM invoices WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM client_receipts WHERE project_id IN (${mine})`);
  await pool.query(`UPDATE direct_expenses SET reversal_ledger_id = NULL WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM project_finance WHERE reversal_of IS NOT NULL AND project_id IN (${mine})`);
  await pool.query(`DELETE FROM direct_expenses WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM expense_categories WHERE name LIKE '${PREFIX}%'`);
  await pool.query(`DELETE FROM change_order_receipts WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM change_orders WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM project_tracking_attachments WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM project_documents WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM project_tracking_updates WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM project_phases WHERE project_id IN (${mine})`);
  await pool.query(`DELETE FROM projects WHERE name LIKE '${PREFIX}%'`);
  await pool.query(`DELETE FROM leads WHERE name LIKE '${PREFIX}%'`);
  await pool.query(`DELETE FROM client_documents WHERE client_id IN (SELECT id FROM clients WHERE name LIKE '${PREFIX}%')`);
  await pool.query(`DELETE FROM clients WHERE name LIKE '${PREFIX}%'`);
  const mineUsers = `SELECT id FROM users WHERE email LIKE '${PREFIX}-%@example.test'`;
  await pool.query(`DELETE FROM auth_audit_log WHERE actor_id IN (${mineUsers}) OR target_id IN (${mineUsers}) OR detail->>'email' LIKE '${PREFIX}-%'`);
  // Payroll tables hold RESTRICT references to users; test payroll data is removed first (runs are removed only when every line belongs to a test user).
  await pool.query(`DELETE FROM payroll_payments WHERE user_id IN (${mineUsers})`);
  await pool.query(`DELETE FROM staff_advance_recoveries WHERE user_id IN (${mineUsers})`);
  await pool.query(`DELETE FROM payroll_lines WHERE user_id IN (${mineUsers})`);
  await pool.query('DELETE FROM payroll_runs r WHERE NOT EXISTS (SELECT 1 FROM payroll_lines l WHERE l.run_id = r.id) AND r.created_by IN (SELECT id FROM users WHERE email LIKE \'' + PREFIX + '-%@example.test\')');
  await pool.query(`DELETE FROM staff_advances WHERE user_id IN (${mineUsers})`);
  await pool.query(`DELETE FROM staff_salary_profiles WHERE user_id IN (${mineUsers})`);
  await pool.query(`DELETE FROM users WHERE email LIKE '${PREFIX}-%@example.test'`);
}
export const TEST_PREFIX = PREFIX;

export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

export { pdfText } from './pdfText.js';
