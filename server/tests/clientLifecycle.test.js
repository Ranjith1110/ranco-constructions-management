import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { cleanup, createClient, createUser, SKIP_NO_DATABASE } from './helpers.js';
import { api, leadName, makeLead } from './leadHelpers.js';
import { api as projectApi, makeStaff } from './projectHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

const STAGES = ['new', 'contacted', 'qualified', 'site_visit', 'proposal_sent', 'negotiation', 'won', 'lost'];
const move = (user, id, stage, extra = {}) => api('patch', `/leads/${id}/stage`, user, { stage, ...extra });
const life = async (user, query = '') => (await api('get', `/clients/lifecycle${query}`, user)).body;
const mine = (body, lead) => body.records.find((r) => r.lead_id === lead.id);

describe('client lifecycle (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('every one of the eight stages is listed and counted from the leads table, in step with lead changes', async () => {
    const user = await createUser({ role: 'project_manager' });
    const token = leadName('life').replace(/\s+/g, '-');
    const lead = await makeLead(user, { name: token });
    assert.equal(mine(await life(user, `?search=${token}`), lead).stage, 'new');
    assert.equal(mine(await life(user, `?search=${token}`), lead).record_type, 'prospect');

    for (const stage of ['contacted', 'qualified', 'site_visit', 'proposal_sent', 'negotiation']) {
      assert.equal((await move(user, lead.id, stage)).status, 200);
      const body = await life(user, `?search=${token}`);
      assert.equal(mine(body, lead).stage, stage, `forward to ${stage}`);
      assert.equal(body.stage_counts[stage], 1);
      assert.equal(Object.keys(body.stage_counts).join(), STAGES.join(), 'all eight stage keys always present');
    }
    assert.equal((await move(user, lead.id, 'qualified')).status, 200);
    assert.equal(mine(await life(user, `?search=${token}`), lead).stage, 'qualified', 'backward move');
    assert.equal((await move(user, lead.id, 'contacted')).status, 200);
    assert.equal(mine(await life(user, `?search=${token}`), lead).stage, 'contacted', 'direct backward move');
  });

  test('stage filter and search work together; counts ignore the stage filter but respect search', async () => {
    const user = await createUser();
    const token = leadName('mix').replace(/\s+/g, '-');
    const a = await makeLead(user, { name: `${token}-a`, email: `${token}@example.test` });
    const b = await makeLead(user, { name: `${token}-b`, company: 'Other Co' });
    await move(user, b.id, 'site_visit');
    const all = await life(user, `?search=${token}`);
    assert.equal(all.total_leads, 2);
    const onlySite = await life(user, `?search=${token}&stage=site_visit`);
    assert.deepEqual(onlySite.records.map((r) => r.lead_id), [b.id]);
    assert.equal(onlySite.stage_counts.new, 1, 'other tabs keep their count while one stage is filtered');
    assert.equal(onlySite.pagination.total, 1);
    assert.equal((await life(user, `?search=${token}&stage=lost`)).records.length, 0);
    assert.deepEqual((await life(user, `?search=${token}@example&stage=new`)).records.map((r) => r.lead_id), [a.id], 'email search');
    assert.deepEqual((await life(user, '?search=Other%20Co&stage=site_visit')).records.map((r) => r.lead_id), [b.id], 'company search');
    assert.equal((await api('get', '/clients/lifecycle?stage=bogus', user)).status, 400);
    assert.equal((await api('get', '/clients/lifecycle?search%5B%5D=x', user)).status, 400);
    assert.equal((await life(user, `?search=${token}&limit=1&page=2`)).records.length, 1, 'pagination');
  });

  test('won converts once and links the client; lost creates no client; reopen reflects the new stage; reconversion reuses the client', async () => {
    const user = await createUser();
    const clientCountBefore = (await pool.query('SELECT COUNT(*)::int AS n FROM clients')).rows[0].n;
    const token = leadName('won').replace(/\s+/g, '-');
    const lead = await makeLead(user, { name: token, phone: '9811122233' });
    await move(user, lead.id, 'negotiation');
    const conv = await api('post', `/leads/${lead.id}/convert`, user, { confirm: true });
    assert.equal(conv.status, 200);
    let rec = mine(await life(user, `?search=${token}&stage=won`), lead);
    assert.equal(rec.record_type, 'converted');
    assert.equal(rec.client_id, conv.body.lead.converted_client_id);
    assert.ok(rec.converted_at);

    const clientRows = (await api('get', `/clients?search=${token}`, user)).body.clients;
    assert.equal(clientRows.length, 1, 'client appears exactly once in All Clients');
    const options = (await api('get', '/projects/options', user)).body.clients.map((c) => c.id);
    assert.ok(options.includes(rec.client_id));

    // reopen keeps the historical client link; stage is the new active one
    assert.equal((await api('post', `/leads/${lead.id}/reopen`, user, { stage: 'qualified', confirm: true, reason: 'back again' })).status, 200);
    rec = mine(await life(user, `?search=${token}`), lead);
    assert.equal(rec.stage, 'qualified');
    assert.equal(rec.is_converted, true, 'historical conversion preserved');
    assert.equal(rec.client_id, clientRows[0].id);
    assert.equal((await api('get', `/clients/${rec.client_id}`, user)).status, 200, 'client not deleted');
    assert.equal((await api('post', `/leads/${lead.id}/convert`, user, { confirm: true })).status, 200);
    assert.equal((await api('get', `/clients?search=${token}`, user)).body.clients.length, 1, 'no duplicate client on reconversion');

    // lost prospect: visible under Lost, never a client, never a project option
    const lostToken = leadName('lost').replace(/\s+/g, '-');
    const lost = await makeLead(user, { name: lostToken });
    assert.equal((await move(user, lost.id, 'lost', { reason: 'Budget too low' })).status, 200);
    const lostRec = mine(await life(user, `?search=${lostToken}&stage=lost`), lost);
    assert.equal(lostRec.stage, 'lost');
    assert.equal(lostRec.lost_reason, 'Budget too low');
    assert.equal(lostRec.client_id, null);
    assert.equal((await api('get', `/clients?search=${lostToken}`, user)).body.clients.length, 0, 'no client for a lost lead');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM clients')).rows[0].n, clientCountBefore + 1, 'only the converted lead created a client');
    assert.ok(!(await api('get', '/projects/options', user)).body.clients.some((c) => c.name === lostToken), 'lost lead not a project client option');
    assert.equal((await api('post', `/leads/${lost.id}/reopen`, user, { stage: 'new', confirm: true })).status, 200);
    assert.equal(mine(await life(user, `?search=${lostToken}`), lost).stage, 'new', 'reopened lost lead shows its new stage');
  });

  test('direct clients and unconverted leads stay separate; client statistics exclude prospects; existing projects stay intact', async () => {
    const staff = await makeStaff();
    const before = (await api('get', '/clients/statistics', staff.admin)).body;
    const token = leadName('pros').replace(/\s+/g, '-');
    const prospect = await makeLead(staff.admin, { name: token });
    const direct = await createClient('direct');
    const after1 = (await api('get', '/clients/statistics', staff.admin)).body;
    assert.equal(after1.total, before.total + 1, 'only the direct client is counted; the prospect is not a client');
    assert.equal((await life(staff.admin, `?search=${token}`)).records.length, 1);
    assert.equal(mine(await life(staff.admin, `?search=${token}`), prospect).client_id, null);
    assert.ok(!(await life(staff.admin, '?limit=500')).records.some((r) => r.client_id === direct.id), 'direct clients have no fabricated lead record');
    assert.ok((await api('get', `/clients?search=${encodeURIComponent(direct.name)}`, staff.admin)).body.clients.some((c) => c.id === direct.id));
    assert.ok(!(await api('get', '/projects/options', staff.admin)).body.clients.some((c) => c.name === token), 'unconverted prospect is not a project client');
    const proj = await projectApi('post', '/projects', staff.admin, { name: leadName('proj'), client_id: direct.id, location: 'Chennai', budget: 1000 });
    assert.equal(proj.status, 201, JSON.stringify(proj.body));
    assert.equal((await api('get', `/clients/${direct.id}/projects`, staff.admin)).body.projects.length, 1);
    assert.equal((await api('get', `/clients/${direct.id}/invoices`, staff.admin)).status, 200);
    assert.equal((await api('get', `/clients/${direct.id}/documents`, staff.admin)).status, 200);
  });

  test('unauthorized access is rejected', async () => {
    const staff = await makeStaff();
    const clientUser = await createUser({ role: 'client' });
    const vendorUser = await createUser({ role: 'vendor' });
    assert.equal((await api('get', '/clients/lifecycle', clientUser)).status, 403);
    assert.equal((await api('get', '/clients/lifecycle', vendorUser)).status, 403);
    assert.equal((await api('get', '/clients/lifecycle', { token: 'bad' })).status, 401);
    assert.equal((await api('get', '/clients/lifecycle', staff.engineer)).status, 200);
  });
});
