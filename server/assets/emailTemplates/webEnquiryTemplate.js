// New web enquiry notification. Email clients support only a small part of HTML/CSS, so this uses nested tables with
// inline styles and web-safe font stacks. Every customer-supplied value is escaped before it is placed in the markup.

const BRAND = '#2C59A0';
const FONT = "'DM Sans', 'Segoe UI', Helvetica, Arial, sans-serif";

export const escapeHtml = (value) => String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const multiline = (value) => escapeHtml(value).replace(/\r\n|\r|\n/g, '<br>');
const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

const money = (value) => {
    const amount = Number(value);
    return Number.isFinite(amount) && amount > 0 ? `₹${amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '';
};

const formatWhen = (date, timeZone) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(date) + ` (${timeZone})`;

const row = (label, valueHtml) => `
<tr>
  <td style="padding:8px 12px 8px 0;width:38%;vertical-align:top;font:600 12px/1.5 ${FONT};color:#64748b;">${escapeHtml(label)}</td>
  <td style="padding:8px 0;vertical-align:top;font:500 14px/1.5 ${FONT};color:#0f172a;word-break:break-word;">${valueHtml}</td>
</tr>`;

const section = (title, rows) => `
<tr><td style="padding:20px 28px 0 28px;">
  <div style="font:700 12px/1.4 ${FONT};letter-spacing:.06em;text-transform:uppercase;color:${BRAND};padding-bottom:6px;border-bottom:1px solid #e2e8f0;">${escapeHtml(title)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:4px;">${rows.join('')}</table>
</td></tr>`;

/**
 * @param {object} lead     name, company, phone, email, location, project_type, budget, requirement, source, stage, created_at
 * @param {string} leadUrl  link to the protected lead page (no tokens)
 * @returns {{subject:string, html:string, text:string}}
 */
export function renderWebEnquiryEmail({ lead, leadUrl, timeZone = 'Asia/Kolkata', companyName = 'Vasantha Construction Management' }) {
    const name = oneLine(lead.name) || 'New customer';
    const when = formatWhen(new Date(lead.created_at), timeZone);
    const budget = money(lead.budget);
    const stage = 'New';
    const dash = '<span style="color:#94a3b8;">Not provided</span>';
    const val = (v) => (oneLine(v) ? escapeHtml(oneLine(v)) : dash);

    const customerRows = [
        row('Full name', val(lead.name)),
        row('Company', val(lead.company)),
        row('Phone', lead.phone ? `<a href="tel:${escapeHtml(lead.phone.replace(/[^+\d]/g, ''))}" style="color:${BRAND};text-decoration:none;">${escapeHtml(lead.phone)}</a>` : dash),
        row('Email', lead.email ? `<a href="mailto:${escapeHtml(lead.email)}" style="color:${BRAND};text-decoration:none;">${escapeHtml(lead.email)}</a>` : dash),
        row('Project location', val(lead.location)),
    ];
    const projectRows = [
        row('Project type', val(lead.project_type)),
        row('Estimated budget', budget ? escapeHtml(budget) : dash),
        row('Requirements', lead.requirement ? multiline(lead.requirement) : dash),
        row('Submitted', escapeHtml(when)),
        row('Lead source', escapeHtml(lead.source)),
        row('Initial stage', escapeHtml(stage)),
    ];

    const html = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>New web enquiry</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">New enquiry from ${escapeHtml(name)} via the public enquiry form.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f1f5f9;">
<tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;">
    <tr><td style="background:${BRAND};border-radius:8px 8px 0 0;padding:22px 28px;">
      <div style="font:700 18px/1.3 ${FONT};color:#ffffff;">${escapeHtml(companyName)}</div>
      <div style="margin-top:4px;font:500 13px/1.4 ${FONT};color:#dbe7f7;">New enquiry notification</div>
    </td></tr>
    <tr><td style="padding:24px 28px 0 28px;">
      <span style="display:inline-block;padding:3px 10px;border-radius:4px;background:#e8effa;color:${BRAND};font:700 11px/1.6 ${FONT};letter-spacing:.04em;text-transform:uppercase;">Source: Web Enquiry</span>
      <h1 style="margin:12px 0 8px 0;font:700 20px/1.3 ${FONT};color:#0f172a;">New enquiry from ${escapeHtml(name)}</h1>
      <p style="margin:0;font:400 14px/1.6 ${FONT};color:#334155;">A new construction enquiry has been submitted through your public enquiry form. Review the customer information below and follow up through Lead Management.</p>
    </td></tr>
    ${section('Customer information', customerRows)}
    ${section('Project information', projectRows)}
    <tr><td align="center" style="padding:28px;">
      <a href="${escapeHtml(leadUrl)}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font:700 14px/1 ${FONT};padding:13px 24px;border-radius:6px;">View Lead in Dashboard</a>
      <div style="margin-top:10px;font:400 12px/1.5 ${FONT};color:#64748b;">You will be asked to sign in if you are not already.</div>
    </td></tr>
    <tr><td style="border-top:1px solid #e2e8f0;padding:16px 28px;font:400 12px/1.6 ${FONT};color:#64748b;">
      ${escapeHtml(companyName)}<br>This is an automated notification. ${lead.email ? 'You can reply to this email to reach the customer directly.' : 'The customer did not provide an email address, so replies are not addressed to them.'}
    </td></tr>
  </table>
</td></tr></table></body></html>`;

    const line = (label, value) => `${label}: ${oneLine(value) || 'Not provided'}`;
    const text = [
        `${companyName} - New enquiry notification`,
        '',
        'A new construction enquiry has been submitted through your public enquiry form.',
        'Review the details below and follow up through Lead Management.',
        '',
        'CUSTOMER',
        line('Full name', lead.name),
        line('Company', lead.company),
        line('Phone', lead.phone),
        line('Email', lead.email),
        line('Project location', lead.location),
        '',
        'PROJECT',
        line('Project type', lead.project_type),
        line('Estimated budget', budget),
        `Requirements:\n${String(lead.requirement ?? '').trim() || 'Not provided'}`,
        line('Submitted', when),
        'Lead source: Web Enquiry',
        `Initial stage: ${stage}`,
        '',
        `View Lead in Dashboard: ${leadUrl}`,
        '(Sign-in required.)',
        '',
        'This is an automated notification.',
    ].join('\n');

    return { subject: `New Construction Enquiry – ${name}`, html, text };
}
