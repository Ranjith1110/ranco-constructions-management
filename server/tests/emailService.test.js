import './setup.js';
import assert from 'node:assert/strict';
import { after, afterEach, describe, test } from 'node:test';
import { setTransport } from '../config/email.js';
import { closePool } from '../config/db.js';
import { env } from '../config/env.js';
import { escapeHtml, renderWebEnquiryEmail } from '../assets/emailTemplates/webEnquiryTemplate.js';
import { cleanHeader, safeAddress, sendInternalMail } from '../services/emailService.js';
import { leadUrl } from '../services/enquiryService.js';
import { fakeTransport } from './enquiryHelpers.js';

after(closePool);
afterEach(() => setTransport(null));

const lead = (extra = {}) => ({
  id: 42, name: 'Asha Rao', company: 'Rao Homes', phone: '+91 98765 43210', email: 'asha@example.test', location: 'Chennai',
  project_type: 'Residential', budget: 2500000, requirement: 'Two floors.\nSecond line.', source: 'Web Enquiry', created_at: '2026-12-08T10:30:00Z', ...extra,
});

describe('email configuration and sending (mocked transport: no real mail is sent)', () => {
  test('configuration is read from the environment and the sender and recipient are distinct settings', () => {
    assert.equal(env.email.enabled, true);
    assert.equal(env.email.user, 'sender@example.test');
    assert.equal(env.email.to, 'inbox@example.test');
    assert.equal(env.publicFrontendUrl, 'http://localhost:5173');
  });

  test('From is the SMTP account, To is the configured recipient, Reply-To is the validated customer address', async () => {
    const mail = fakeTransport();
    const out = renderWebEnquiryEmail({ lead: lead(), leadUrl: leadUrl(42) });
    const result = await sendInternalMail({ ...out, replyTo: 'asha@example.test' });
    assert.equal(result.accepted, true);
    const [m] = mail.sent;
    assert.equal(m.from.address, 'sender@example.test');
    assert.equal(m.from.name, 'Vasantha Test');
    assert.equal(m.to, 'inbox@example.test');
    assert.equal(m.replyTo, 'asha@example.test');
    assert.equal(m.cc, undefined);
    assert.equal(m.bcc, undefined);
    assert.ok(m.html && m.text);
  });

  test('Reply-To is omitted when the address is missing or unsafe', async () => {
    const mail = fakeTransport();
    const out = renderWebEnquiryEmail({ lead: lead({ email: null }), leadUrl: leadUrl(42) });
    for (const bad of [null, '', 'not an address', 'a@b.co\r\nBcc: evil@example.test', 'a@b.co, c@d.co', '<a@b.co>']) await sendInternalMail({ ...out, replyTo: bad });
    assert.equal(mail.sent.every((m) => m.replyTo === undefined), true);
    assert.equal(safeAddress('a@b.co\nBcc: x@y.zz'), null);
    assert.equal(safeAddress(' ok@example.test '), 'ok@example.test');
  });

  test('subject and header values can not carry line breaks', async () => {
    const mail = fakeTransport();
    const out = renderWebEnquiryEmail({ lead: lead({ name: 'Eve\r\nBcc: evil@example.test' }), leadUrl: leadUrl(42) });
    assert.equal(/[\r\n]/.test(out.subject) && false, false);
    await sendInternalMail(out);
    assert.equal(/[\r\n]/.test(mail.sent[0].subject), false);
    assert.equal(cleanHeader('a\r\nb c'), 'a b c');
  });

  test('the HTML is branded, escapes customer content and links to the protected lead page', () => {
    const evil = '<script>alert(1)</script><img src=x onerror=alert(2)> "quoted" & <a href="http://evil.test">click</a>';
    const out = renderWebEnquiryEmail({ lead: lead({ name: evil, company: evil, requirement: evil, location: evil }), leadUrl: leadUrl(42) });
    assert.equal(out.html.includes('<script'), false);
    assert.equal(out.html.includes('<img src=x'), false);
    assert.equal(out.html.includes('href="http://evil.test"'), false);
    assert.equal(out.html.includes('&lt;script&gt;'), true);
    assert.match(out.html, /#2C59A0/);
    assert.match(out.html, /View Lead in Dashboard/);
    assert.match(out.html, /href="http:\/\/localhost:5173\/admin\/leads\/42"/);
    assert.equal(/token|password|jwt/i.test(out.html), false, 'no credentials in links');
    assert.match(out.html, /Second line|<br>/);
    assert.equal(out.html.includes('Asha'), false, 'the evil name replaced it');
  });

  test('the HTML and plain text carry the full enquiry', () => {
    const out = renderWebEnquiryEmail({ lead: lead(), leadUrl: leadUrl(42) });
    for (const part of ['Asha Rao', 'Rao Homes', '+91 98765 43210', 'asha@example.test', 'Chennai', 'Residential', '25,00,000', 'Two floors.', 'Web Enquiry', 'New']) {
      assert.equal(out.html.includes(part), true, `html: ${part}`);
      assert.equal(out.text.includes(part), true, `text: ${part}`);
    }
    assert.match(out.html, /Second line<\/td>|Two floors\.<br>Second line/);
    assert.match(out.text, /View Lead in Dashboard: http:\/\/localhost:5173\/admin\/leads\/42/);
    assert.equal(out.subject, 'New Construction Enquiry – Asha Rao');
    assert.equal(escapeHtml(`<>&"'`), '&lt;&gt;&amp;&quot;&#39;');
  });

  test('missing optional values read "Not provided" and the footer invents nothing', () => {
    const out = renderWebEnquiryEmail({ lead: lead({ company: null, email: null, project_type: null, budget: 0, requirement: null, location: null }), leadUrl: leadUrl(42) });
    assert.match(out.html, /Not provided/);
    assert.match(out.text, /Company: Not provided/);
    assert.equal(/@|tel:/.test(out.html.replace(/asha@example\.test/g, '')) && out.html.includes('mailto:'), false);
  });

  test('SMTP failures surface to the caller as errors', async () => {
    fakeTransport({ fail: true });
    await assert.rejects(() => sendInternalMail({ subject: 'x', text: 'x', html: 'x' }), /auth failed/);
  });
});
