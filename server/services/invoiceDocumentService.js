import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { buildPdf } from '../utils/simplePdf.js';
import { buildInvoiceEmail } from '../assets/emailTemplates/invoiceTemplate.js';
import { companyLogoForPdf, getCompany } from './companyService.js';
import { sendMail, safeAddress, isEmailEnabled } from './emailService.js';
import { fetchInvoice, getInvoice } from './invoiceService.js';
import { loadProject } from './projectAccess.js';
import * as authModel from '../models/authModel.js';

// Invoice documents. An ISSUED invoice is rendered from the company/client snapshots stored at issue time, so later edits
// to Company Settings or the client record never change an invoice that was already issued. The payment block is a
// current statement (it changes as money is allocated) and is labelled as such.

const money = (n) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const kindTitle = (inv) => (inv.status === 'cancelled' ? 'INVOICE - CANCELLED' : inv.status === 'draft' ? 'DRAFT INVOICE' : inv.document_kind === 'tax_invoice' ? 'TAX INVOICE' : 'INVOICE');

async function context(user, id) {
  const { invoice } = await getInvoice(user, id);
  const issued = invoice.status !== 'draft';
  const company = issued ? (await pool.query('SELECT company_snapshot FROM invoices WHERE id = $1', [id])).rows[0].company_snapshot : await getCompany();
  const client = issued ? (await pool.query('SELECT client_snapshot FROM invoices WHERE id = $1', [id])).rows[0].client_snapshot : { name: invoice.client_name, company: invoice.client_company, email: invoice.client_email, phone: invoice.client_phone };
  return { invoice, company: company ?? {}, client: client ?? {} };
}

export async function buildInvoicePdf(user, id) {
  const { invoice: inv, company, client } = await context(user, id);
  const head = [company.legal_name ?? '(company name not set)', [company.address, company.city, company.state, company.postal_code].filter(Boolean).join(', '),
    [company.phone, company.email].filter(Boolean).join(' | '), company.gstin ? `GSTIN: ${company.gstin}` : ''].filter(Boolean);
  const split = inv.tax_split;
  const taxLines = inv.tax_treatment !== 'gst' ? [`Tax treatment: ${inv.tax_treatment === 'non_gst' ? 'Non-GST' : inv.tax_treatment === 'exempt' ? 'Exempt' : 'Zero-rated'}`]
    : split?.type === 'CGST_SGST' ? [`CGST @ ${inv.gst_rate / 2}%: Rs. ${money(split.cgst)}`, `SGST @ ${inv.gst_rate / 2}%: Rs. ${money(split.sgst)}`]
      : split?.type === 'IGST' ? [`IGST @ ${inv.gst_rate}%: Rs. ${money(split.igst)}`] : [`GST @ ${inv.gst_rate}%: Rs. ${money(inv.gst_amount)}`];
  const notice = inv.tax_treatment === 'gst' && inv.document_kind !== 'tax_invoice' ? ['This document is not a GST tax invoice: required company details were missing when it was prepared.'] : [];
  const pdf = buildPdf({
    logo: await companyLogoForPdf(company),
    title: kindTitle(inv),
    subtitle: head,
    sections: [
      { heading: 'Invoice details', lines: [`Invoice no: ${inv.invoice_no ?? 'Draft (not numbered)'}`, `Invoice date: ${inv.invoice_date}`, `Due date: ${inv.due_date ?? 'On receipt'}`, `Project: ${inv.project_name}`, ...(inv.phase_name ? [`Milestone: ${inv.phase_name}`] : []), ...(inv.contract_ref ? [`Contract ref: ${inv.contract_ref}`] : [])] },
      { heading: 'Bill to', lines: [client.name, client.company, [client.address, client.city, client.state, client.postal_code].filter(Boolean).join(', '), [client.phone, client.email].filter(Boolean).join(' | '), client.gstin ? `GSTIN: ${client.gstin}` : ''].filter(Boolean) },
      { heading: inv.description, table: { columns: [{ title: '#', width: 1 }, { title: 'Description', width: 7 }, { title: 'Qty', width: 1.5, align: 'right' }, { title: 'Rate', width: 2.5, align: 'right' }, { title: 'Taxable amount', width: 3, align: 'right' }],
        rows: inv.items.map((it) => [String(it.line_no), it.description, String(it.quantity), money(it.unit_rate), money(it.amount)]) } },
      { heading: 'Summary', lines: [`Taxable amount: Rs. ${money(inv.taxable_amount)}`, ...taxLines, `Total invoice value: Rs. ${money(inv.gross_amount)}`, ...notice] },
      ...(inv.status === 'issued' ? [{ heading: `Payment statement as of ${new Date().toISOString().slice(0, 10)}`, lines: [`Amount paid: Rs. ${money(inv.paid_amount)}`, `Outstanding: Rs. ${money(inv.outstanding_amount)}`] }] : []),
      ...(inv.allocations.length ? [{ table: { columns: [{ title: 'Receipt', width: 3 }, { title: 'Date', width: 3 }, { title: 'Mode', width: 3 }, { title: 'Amount', width: 3, align: 'right' }], rows: inv.allocations.map((a) => [a.receipt_no, a.paid_on, a.payment_mode, money(a.amount)]) } }] : []),
      ...((company.payment_instructions || company.invoice_notes || inv.notes || company.authorized_signatory) ? [{ heading: 'Notes', lines: [company.payment_instructions && `Payment instructions: ${company.payment_instructions}`, inv.notes, company.invoice_notes, company.authorized_signatory && `Authorized signatory: ${company.authorized_signatory}`].filter(Boolean).flatMap((l) => String(l).split(/\r?\n/)) }] : []),
    ],
  });
  return { buffer: pdf, filename: `${inv.invoice_no ?? `draft-${inv.id}`}.pdf` };
}

export async function emailPreview(user, id) {
  const { invoice, client } = await context(user, id);
  if (invoice.status !== 'issued') throw new HttpError(409, 'Only an issued invoice can be emailed', 'NOT_ISSUED');
  const company = await getCompany();
  const to = safeAddress(invoice.client_email ?? client.email);
  const mail = buildInvoiceEmail({ invoice, company });
  return { recipient: to, client_name: invoice.client_name, subject: mail.subject, email_enabled: isEmailEnabled(), attachment: `${invoice.invoice_no}.pdf` };
}

/** Sends the invoice to the client's email ON RECORD. The caller must confirm that exact address; the outcome is logged either way. */
export async function sendEmail(actor, id, body, ip) {
  const head = await fetchInvoice(pool, id);
  if (!head) throw new HttpError(404, 'Invoice not found');
  await loadProject(pool, actor, head.project_id, 'pay');
  const preview = await emailPreview(actor, id);
  if (!preview.recipient) throw new HttpError(422, 'This client has no valid email address on record', 'NO_RECIPIENT');
  if (body?.confirm_recipient !== preview.recipient) throw new HttpError(400, 'Confirm the recipient address shown before sending', 'CONFIRM_REQUIRED');
  if (!preview.email_enabled) throw new HttpError(424, 'Email is not configured on this server', 'EMAIL_DISABLED');
  const { invoice } = await getInvoice(actor, id);
  const company = await getCompany();
  const mail = buildInvoiceEmail({ invoice, company });
  const pdf = await buildInvoicePdf(actor, id);
  try {
    await sendMail({ to: preview.recipient, subject: mail.subject, text: mail.text, html: mail.html, attachments: [{ filename: pdf.filename, content: pdf.buffer, contentType: 'application/pdf' }], replyTo: company.email });
  } catch (error) {
    await pool.query("INSERT INTO invoice_email_log (invoice_id, recipient, outcome, error, sent_by) VALUES ($1, $2, 'failed', $3, $4)", [id, preview.recipient, String(error.code ?? error.message).slice(0, 200), actor.id]);
    throw error instanceof HttpError ? error : new HttpError(424, 'The email could not be sent. Nothing was delivered.', 'EMAIL_FAILED');
  }
  await pool.query("INSERT INTO invoice_email_log (invoice_id, recipient, outcome, sent_by) VALUES ($1, $2, 'accepted', $3)", [id, preview.recipient, actor.id]);
  await authModel.recordAudit(pool, { event: 'invoice_emailed', actorId: actor.id, detail: { project_id: head.project_id, invoice_id: id }, ip });
  return { accepted: true, recipient: preview.recipient, message: 'The mail server accepted the message. This is not a delivery guarantee.' };
}

/** Prepares a WhatsApp click-to-chat link. Opening it sends nothing; the PDF is downloaded and attached manually (no public file URL is created). */
export async function whatsappLink(user, id) {
  const { invoice, company } = await context(user, id);
  if (invoice.status !== 'issued') throw new HttpError(409, 'Only an issued invoice can be shared', 'NOT_ISSUED');
  let digits = String(invoice.client_phone ?? '').replace(/\D/g, '');
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length < 11 || digits.length > 15) throw new HttpError(422, 'This client has no valid phone number for WhatsApp', 'NO_PHONE');
  const text = [`Dear ${invoice.client_name},`, `Invoice ${invoice.invoice_no} for project ${invoice.project_name} from ${company.legal_name ?? 'us'}.`,
    `Invoice amount: Rs. ${money(invoice.gross_amount)}`, `Due date: ${invoice.due_date ?? 'On receipt'}`, `Outstanding: Rs. ${money(invoice.outstanding_amount)}`, 'The invoice PDF will follow as an attachment.'].join('\n');
  return { url: `https://wa.me/${digits}?text=${encodeURIComponent(text)}`, message: text, note: 'Opening WhatsApp does not send anything. Attach the downloaded PDF and press send yourself.' };
}
