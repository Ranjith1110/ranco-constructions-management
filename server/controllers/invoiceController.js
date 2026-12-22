import { handler, ip, sendBuffer } from '../utils/controllerHelpers.js';
import * as invoices from '../services/invoiceService.js';
import * as income from '../services/incomeService.js';
import * as docs from '../services/invoiceDocumentService.js';
import { fetchInvoice } from '../services/invoiceService.js';
import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';

const id = (req) => Number(req.params.invoiceId);
const key = (req) => req.get('Idempotency-Key');

export const get = handler(async (req, res) => res.json(await invoices.getInvoice(req.user, id(req))));
export const update = handler(async (req, res) => res.json(await invoices.updateDraft(req.user, id(req), req.body, ip(req))));
export const issue = handler(async (req, res) => res.json(await invoices.issue(req.user, id(req), ip(req))));
export const cancel = handler(async (req, res) => res.json(await invoices.cancel(req.user, id(req), req.body, ip(req))));
export const pay = handler(async (req, res) => {
  const inv = await fetchInvoice(pool, id(req));
  if (!inv) throw new HttpError(404, 'Invoice not found');
  const result = await income.recordIncome(req.user, inv.project_id, { ...req.body, invoice_id: inv.id }, key(req), ip(req));
  res.status(result.created ? 201 : 200).json(result);
});
export const allocate = handler(async (req, res) => res.json(await income.allocateAdvance(req.user, id(req), req.body, ip(req))));
export const pdf = handler(async (req, res) => {
  const { buffer, filename } = await docs.buildInvoicePdf(req.user, id(req));
  res.set('Cache-Control', 'private, no-store');
  sendBuffer(res, buffer, 'application/pdf', filename);
});
export const emailPreview = handler(async (req, res) => res.json(await docs.emailPreview(req.user, id(req))));
export const email = handler(async (req, res) => res.json(await docs.sendEmail(req.user, id(req), req.body, ip(req))));
export const whatsapp = handler(async (req, res) => res.json(await docs.whatsappLink(req.user, id(req))));
