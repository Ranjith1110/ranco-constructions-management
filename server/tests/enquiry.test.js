import './setup.js';
import assert from 'node:assert/strict';
import { after, afterEach, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import { setTransport } from '../config/email.js';
import pool, { closePool } from '../config/db.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, timeline } from './leadHelpers.js';
import { enquiryBody, fakeTransport, settle, submit } from './enquiryHelpers.js';

after(async () => {
  await settle();
  await cleanup();
  await closePool();
});
afterEach(async () => {
  await settle();
  setTransport(null);
});

const leadsFor = async (name) => (await pool.query('SELECT * FROM leads WHERE name = $1', [name])).rows;
const notification = async (leadId) => (await pool.query('SELECT * FROM enquiry_notifications WHERE lead_id = $1', [leadId])).rows[0];

describe('public web enquiry (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('an unauthenticated submission becomes a New Web Enquiry lead with a timeline entry', async () => {
    const mail = fakeTransport();
    const body = enquiryBody();
    const res = await submit(body);
    assert.equal(res.status, 201);
    assert.deepEqual(Object.keys(res.body).sort(), ['message', 'received'], 'the response exposes nothing internal');
    const [lead] = await leadsFor(body.fullName);
    assert.equal(lead.stage, 'new');
    assert.equal(lead.source, 'Web Enquiry');
    assert.equal(lead.priority, 'Medium');
    assert.equal(lead.owner_id, null);
    assert.equal(lead.created_by, null);
    assert.equal(lead.email, body.email);
    assert.equal(lead.phone, body.phone);
    assert.equal(lead.company, 'Acme Homes');
    assert.equal(lead.project_type, 'Residential');
    assert.equal(Number(lead.budget), 2500000);
    assert.equal(lead.requirement, body.requirements);

    const admin = await createUser({ role: 'admin' });
    const events = await timeline(admin, lead.id);
    assert.equal(events.length, 1);
    assert.equal(events[0].event_type, 'created');
    assert.equal(events[0].notes, 'Lead created · Source: Web Enquiry');
    assert.ok(Math.abs(new Date(events[0].created_at) - new Date(lead.created_at)) < 5000);

    const viaApi = await api('get', `/leads/${lead.id}`, admin);
    assert.equal(viaApi.body.lead.source, 'Web Enquiry');
    const list = await api('get', `/leads?search=${encodeURIComponent(body.fullName)}&stage=new`, admin);
    assert.equal(list.body.leads.some((l) => l.id === lead.id), true, 'visible in the board/list queries and search');
    await settle();
    assert.equal(mail.sent.length, 1);
  });

  test('rejects invalid requests', async () => {
    fakeTransport();
    for (const bad of [
      { fullName: '' }, { fullName: 123 }, { email: 'nope' }, { phone: 'abc' }, { estimatedBudget: -5 }, { estimatedBudget: 'lots' },
      { fullName: 'x'.repeat(151) }, { requirements: 'x'.repeat(5001) }, { email: ['a@b.co'] }, { projectType: { a: 1 } },
    ]) {
      const res = await submit(enquiryBody(bad));
      assert.equal(res.status, 400, JSON.stringify(bad));
    }
    assert.equal((await submit(enquiryBody({ phone: '', email: '' }))).status, 400, 'needs a way to reach the customer');
    assert.equal((await request(app).post('/api/public/enquiries').send([1])).status, 400);
    assert.equal((await request(app).post('/api/public/enquiries').set('Content-Type', 'application/json').send('{bad')).status, 400);
    const huge = await submit(enquiryBody({ requirements: 'x'.repeat(30000) }));
    assert.ok([400, 413].includes(huge.status), 'oversized bodies are refused');
  });

  test('protected fields are rejected, not copied', async () => {
    fakeTransport();
    for (const extra of [{ stage: 'won' }, { owner_id: 1 }, { created_by: 1 }, { source: 'Referral' }, { priority: 'High' }, { converted_client_id: 1 }, { role: 'admin' }, { cc: 'x@example.test' }, { bcc: 'x@example.test' }, { to: 'x@example.test' }]) {
      const body = enquiryBody(extra);
      const res = await submit(body);
      assert.equal(res.status, 400, JSON.stringify(extra));
      assert.equal((await leadsFor(body.fullName)).length, 0);
    }
  });

  test('a honeypot hit looks successful but stores and sends nothing', async () => {
    const mail = fakeTransport();
    const body = enquiryBody({ website: 'http://spam.example' });
    const res = await submit(body);
    assert.equal(res.status, 201);
    assert.equal((await leadsFor(body.fullName)).length, 0);
    await settle();
    assert.equal(mail.sent.length, 0);
  });

  test('duplicate submissions create one lead and one email', async () => {
    const mail = fakeTransport();
    const body = enquiryBody();
    const key = `enq-key-${process.pid}-${Date.now()}`;
    await Promise.all([1, 2, 3].map(() => submit(body, { 'Idempotency-Key': key })));
    assert.equal((await leadsFor(body.fullName)).length, 1, 'same key');
    const body2 = enquiryBody();
    for (let i = 0; i < 3; i += 1) assert.equal((await submit(body2)).status, 201);
    assert.equal((await leadsFor(body2.fullName)).length, 1, 'same enquiry repeated without a key');
    await settle();
    assert.equal(mail.sent.length, 2);
    assert.equal((await submit(enquiryBody(), { 'Idempotency-Key': 'bad key' })).status, 400);
  });

  test('records email status, and a failed SMTP send never loses the lead', async () => {
    const mail = fakeTransport({ fail: true });
    const body = enquiryBody();
    const res = await submit(body);
    assert.equal(res.status, 201);
    assert.equal(JSON.stringify(res.body).includes('EAUTH'), false);
    await settle();
    const [lead] = await leadsFor(body.fullName);
    assert.ok(lead, 'lead is saved');
    const n = await notification(lead.id);
    assert.equal(n.status, 'failed');
    assert.equal(n.attempts, 2, 'bounded retries');
    assert.equal(n.last_error, 'EAUTH', 'only a short code is stored');
    assert.equal(mail.attempts, 2);
    assert.equal(JSON.stringify(n).includes('secret'), false);
    assert.equal((await leadsFor(body.fullName)).length, 1, 'no second lead');
    const admin = await createUser({ role: 'admin' });
    assert.equal((await timeline(admin, lead.id)).length, 1);
  });

  test('sent status is recorded and a lead is never emailed twice', async () => {
    const mail = fakeTransport();
    const body = enquiryBody();
    await submit(body);
    await settle();
    const [lead] = await leadsFor(body.fullName);
    const n = await notification(lead.id);
    assert.equal(n.status, 'sent');
    assert.ok(n.sent_at);
    const { queueNotification } = await import('../services/enquiryService.js');
    await queueNotification(lead.id);
    assert.equal(mail.sent.length, 1);
  });

  test('the public API exposes nothing else', async () => {
    fakeTransport();
    const body = enquiryBody();
    await submit(body);
    const [lead] = await leadsFor(body.fullName);
    for (const [method, path] of [['get', '/api/leads'], ['get', `/api/leads/${lead.id}`], ['patch', `/api/leads/${lead.id}`], ['delete', `/api/leads/${lead.id}`], ['post', `/api/leads/${lead.id}/convert`], ['get', '/api/clients'], ['get', '/api/projects/options'], ['get', '/api/users']]) {
      assert.equal((await request(app)[method](path)).status, 401, `${method} ${path}`);
    }
    for (const method of ['get', 'put', 'patch', 'delete']) {
      assert.equal([404, 405].includes((await request(app)[method]('/api/public/enquiries')).status), true, `${method} on the public route`);
    }
    assert.equal((await request(app).get(`/api/public/enquiries/${lead.id}`)).status, 404);
  });

  test('web enquiry leads follow the normal pipeline and convert like any other', async () => {
    fakeTransport();
    const admin = await createUser({ role: 'admin' });
    const body = enquiryBody();
    await submit(body);
    const [lead] = await leadsFor(body.fullName);
    for (const stage of ['contacted', 'qualified', 'site_visit', 'proposal_sent', 'negotiation']) {
      const r = await api('patch', `/leads/${lead.id}/stage`, admin, { stage });
      assert.equal(r.status, 200, stage);
    }
    assert.equal((await api('patch', `/leads/${lead.id}/stage`, admin, { stage: 'qualified' })).status, 200, 'backwards');
    assert.equal((await api('post', `/leads/${lead.id}/activities`, admin, { activity_type: 'call', notes: 'Called' })).status, 201);
    const conv = await api('post', `/leads/${lead.id}/convert`, admin, { confirm: true });
    assert.equal(conv.status, 200);
    const client = (await api('get', `/clients/${conv.body.client_id}`, admin)).body.client;
    assert.equal(client.origin, 'lead_conversion');
    assert.equal(client.lead_source, 'Web Enquiry');
    assert.equal(client.name, body.fullName);
    const options = (await api('get', '/projects/options', admin)).body.clients;
    assert.equal(options.some((c) => c.id === conv.body.client_id), true);
  });
});

test('the TEST prefix is used so cleanup finds enquiry rows', () => {
  assert.ok(enquiryBody().fullName.startsWith(TEST_PREFIX));
});
