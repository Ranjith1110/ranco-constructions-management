import assert from 'node:assert/strict';
import pool from '../config/db.js';
import { createClient } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';

export const company = { legal_name: 'Vasantha Test Constructions Pvt Ltd', address: '12 Test Street', city: 'Chennai', state: 'Tamil Nadu', postal_code: '600001', gstin: '33AAAAA0000A1Z5', phone: '9000000000', email: 'accounts@example.test', payment_instructions: 'Pay by bank transfer', authorized_signatory: 'Test Signatory' };

/** Staff, a configured company profile, and a project whose client has an email, a phone and a state. */
export async function financeSetup(extra = {}) {
  const staff = await makeStaff();
  assert((await api('put', '/company-settings', staff.admin, company)).status === 200);
  const client = await createClient('fin');
  await pool.query("UPDATE clients SET email = $2, phone = '9876543210', state = 'Tamil Nadu', address = '5 Client Road', city = 'Chennai' WHERE id = $1", [client.id, `fin${client.id}@example.test`]);
  const { project, phases } = await makeProject(staff.admin, { budget: 1000000, client_id: client.id, site_engineer_id: staff.engineer.id, ...extra });
  return { ...staff, project, phases, clientRecord: client, base: `/projects/${project.id}/finance` };
}

export const draft = (ctx, body = {}, user = ctx.accountant) => api('post', `${ctx.base}/invoices`, user, { description: 'Milestone 1', amount: 118000, tax_treatment: 'gst', gst_rate: 18, ...body });
export const issued = (ctx, body = {}, user = ctx.accountant, key) => api('post', `${ctx.base}/invoices`, user, { description: 'Milestone 1', amount: 118000, tax_treatment: 'gst', gst_rate: 18, issue: true, ...body }, key ? { 'Idempotency-Key': key } : {});
export const income = (ctx, body, user = ctx.accountant, key) => api('post', `${ctx.base}/income`, user, { payment_mode: 'Bank Transfer', ...body }, key ? { 'Idempotency-Key': key } : {});
export const payInvoice = (id, user, body, key) => api('post', `/invoices/${id}/payments`, user, { payment_mode: 'UPI', ...body }, key ? { 'Idempotency-Key': key } : {});
export const overview = async (ctx, user = ctx.admin) => (await api('get', ctx.base, user)).body;
export const ledgerRows = async (projectId, where = '') => (await pool.query(`SELECT entry_type, category, amount::float8 AS amount, source_module, source_id, voucher_no FROM project_finance WHERE project_id = $1 ${where} ORDER BY id`, [projectId])).rows;
