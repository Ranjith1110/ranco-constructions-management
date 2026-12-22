// Invoice email. Table layout with inline styles for email clients; every value is escaped before it enters the markup.
const BRAND = '#0A3A34';
const FONT = "'DM Sans', 'Segoe UI', Helvetica, Arial, sans-serif";
export const escapeHtml = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const money = (n) => `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const row = (label, value) => `<tr><td style="padding:7px 12px 7px 0;font:600 12px/1.4 ${FONT};color:#5F6B67;width:42%;">${escapeHtml(label)}</td><td style="padding:7px 0;font:500 14px/1.4 ${FONT};color:#161616;">${escapeHtml(value)}</td></tr>`;

export function buildInvoiceEmail({ invoice, company }) {
  const name = company.legal_name || 'Ranco Construction Management';
  const subject = `Invoice ${invoice.invoice_no} | ${name}`;
  const contact = [company.phone, company.email].filter(Boolean).join(' · ');
  const text = [
    `Dear ${invoice.client_name},`, '',
    `Please find attached invoice ${invoice.invoice_no} for the project "${invoice.project_name}".`, '',
    `Invoice amount: ${money(invoice.gross_amount)}`, `Due date: ${invoice.due_date ?? 'On receipt'}`, `Outstanding: ${money(invoice.outstanding_amount)}`, '',
    contact ? `For any questions contact ${name}: ${contact}` : `Regards, ${name}`,
  ].join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#F7FAF9;padding:24px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #DDE7E3;border-radius:10px;">
<tr><td style="background:${BRAND};padding:18px 24px;border-radius:10px 10px 0 0;font:700 18px/1.3 ${FONT};color:#ffffff;">${escapeHtml(name)}</td></tr>
<tr><td style="padding:24px;">
<p style="margin:0 0 12px;font:500 15px/1.5 ${FONT};color:#161616;">Dear ${escapeHtml(invoice.client_name)},</p>
<p style="margin:0 0 16px;font:400 14px/1.6 ${FONT};color:#161616;">Please find attached invoice <strong>${escapeHtml(invoice.invoice_no)}</strong> for your project.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #DDE7E3;border-bottom:1px solid #DDE7E3;">
${row('Project', invoice.project_name)}${row('Invoice number', invoice.invoice_no)}${row('Invoice amount', money(invoice.gross_amount))}${row('Due date', invoice.due_date ?? 'On receipt')}${row('Outstanding', money(invoice.outstanding_amount))}
</table>
<p style="margin:16px 0 0;font:400 13px/1.6 ${FONT};color:#5F6B67;">${contact ? `Questions? Contact us: ${escapeHtml(contact)}` : ''}</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}
