import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { cleanup, createUser, SKIP_NO_DATABASE } from './helpers.js';
import { api, istInstant, makeLead, timeline } from './leadHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

const dbLead = async (id) => (await pool.query('SELECT * FROM leads WHERE id = $1', [id])).rows[0];
const log = (user, id, body) => api('post', `/leads/${id}/activities`, user, body);

describe('activity logging (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('every activity type is saved against the right lead and the real user', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    const other = await makeLead(user);
    const labels = { call: 'Call', whatsapp: 'WhatsApp', email: 'Email', meeting: 'Meeting', site_visit: 'Site Visit', note: 'Note' };
    for (const [type, title] of Object.entries(labels)) {
      const res = await log(user, lead.id, { activity_type: type, notes: `  ${type} notes  `, performed_by: 424242, lead_id: other.id });
      assert.equal(res.status, 201, type);
      const a = res.body.activity;
      assert.equal(a.lead_id, lead.id);
      assert.equal(a.activity_type, type);
      assert.equal(a.event_type, 'activity');
      assert.equal(a.title, title);
      assert.equal(a.notes, `${type} notes`);
      assert.equal(a.performed_by, user.id, 'attribution comes from the verified token');
      assert.ok(a.performed_by_name);
      assert.ok(a.created_at);
    }
    const events = await timeline(user, lead.id);
    assert.deepEqual(events.filter((e) => e.event_type === 'activity').map((e) => e.activity_type), ['note', 'site_visit', 'meeting', 'email', 'whatsapp', 'call'], 'newest first');
    assert.equal((await timeline(user, other.id)).length, 1, 'the other lead only has its creation entry');
    const stored = await pool.query("SELECT COUNT(*)::int AS n FROM lead_activities WHERE lead_id = $1 AND event_type = 'activity'", [lead.id]);
    assert.equal(stored.rows[0].n, 6, 'persisted in PostgreSQL');
  });

  test('logging an activity never moves the lead (Site Visit while in Proposal Sent)', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    await api('patch', `/leads/${lead.id}/stage`, user, { stage: 'proposal_sent' });
    const res = await log(user, lead.id, { activity_type: 'site_visit', notes: 'Discussed access and requirements' });
    assert.equal(res.status, 201);
    assert.equal(res.body.lead.stage, 'proposal_sent');
    assert.equal((await dbLead(lead.id)).stage, 'proposal_sent');
    assert.equal((await timeline(user, lead.id)).filter((e) => e.event_type === 'stage_changed').length, 1);
  });

  test('last contacted is set by contact activities, not by notes', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    assert.equal(lead.last_contacted_at, null);
    await log(user, lead.id, { activity_type: 'note', notes: 'internal remark' });
    assert.equal((await dbLead(lead.id)).last_contacted_at, null);
    const call = await log(user, lead.id, { activity_type: 'call', notes: 'spoke with customer' });
    assert.ok(call.body.lead.last_contacted_at);
    assert.ok(call.body.lead.updated_at);
  });

  test('empty or invalid activities are rejected and nothing is saved', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    const bad = [{}, { activity_type: 'call' }, { activity_type: 'call', notes: '' }, { activity_type: 'call', notes: '   ' }, { notes: 'x' },
      { activity_type: 'fax', notes: 'x' }, { activity_type: 'system', notes: 'x' }, { activity_type: 5, notes: 'x' }, { activity_type: 'call', notes: { a: 1 } },
      { activity_type: 'call', notes: 'n'.repeat(5001) }, { activity_type: 'call', notes: 'x', next_follow_up_at: 'tomorrow' }, { activity_type: 'call', notes: 'x', next_follow_up_at: '2031-01-01' }];
    for (const body of bad) assert.equal((await log(user, lead.id, body)).status, 400, JSON.stringify(body).slice(0, 70));
    assert.equal((await timeline(user, lead.id)).length, 1);
    assert.equal((await dbLead(lead.id)).version, lead.version);
  });

  test('follow-up is untouched when omitted and updated (with history) when supplied', async () => {
    const user = await createUser();
    const scheduled = istInstant('2031-04-01', '11:00:00');
    const lead = await makeLead(user, { next_follow_up_at: scheduled });

    const omitted = await log(user, lead.id, { activity_type: 'call', notes: 'left a voicemail' });
    assert.equal(new Date(omitted.body.lead.next_follow_up_at).getTime(), new Date(scheduled).getTime(), 'existing follow-up preserved');

    const next = istInstant('2031-04-08', '09:00:00');
    const supplied = await log(user, lead.id, { activity_type: 'meeting', notes: 'met on site', next_follow_up_at: next });
    assert.equal(supplied.status, 201);
    assert.equal(new Date(supplied.body.lead.next_follow_up_at).toISOString(), '2031-04-08T03:30:00.000Z');
    assert.equal(new Date((await dbLead(lead.id)).next_follow_up_at).toISOString(), '2031-04-08T03:30:00.000Z');
    const kinds = (await timeline(user, lead.id)).map((e) => e.event_type);
    assert.equal(kinds.filter((k) => k === 'follow_up_rescheduled').length, 1);

    await log(user, lead.id, { activity_type: 'call', notes: 'same time again', next_follow_up_at: next });
    assert.equal((await timeline(user, lead.id)).filter((e) => e.event_type === 'follow_up_rescheduled').length, 1, 'an unchanged follow-up adds no history');
  });

  test('closed leads accept notes but not follow-ups', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    await api('patch', `/leads/${lead.id}/stage`, user, { stage: 'lost', reason: 'no budget' });
    assert.equal((await log(user, lead.id, { activity_type: 'note', notes: 'post-mortem' })).status, 201);
    assert.equal((await log(user, lead.id, { activity_type: 'call', notes: 'x', next_follow_up_at: istInstant('2031-01-01', '09:00:00') })).status, 409);
    assert.equal((await timeline(user, lead.id)).filter((e) => e.event_type === 'activity').length, 1, 'the refused entry was rolled back');
  });

  test('unknown or archived leads return 404', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    assert.equal((await log(user, 2147483647, { activity_type: 'call', notes: 'x' })).status, 404);
    await api('delete', `/leads/${lead.id}`, user);
    assert.equal((await log(user, lead.id, { activity_type: 'call', notes: 'x' })).status, 404);
    assert.equal((await api('get', `/leads/${lead.id}/activities`, user)).status, 404);
  });

  test('the timeline pages newest first without gaps or duplicates', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    for (let i = 1; i <= 6; i += 1) await log(user, lead.id, { activity_type: 'note', notes: `note ${i}` });

    const detail = await api('get', `/leads/${lead.id}`, user);
    assert.equal(detail.body.activities.length, 7);
    assert.equal(detail.body.activities[0].notes, 'note 6');

    const seen = [];
    let cursor = null;
    let pages = 0;
    do {
      const res = await api('get', `/leads/${lead.id}/activities?limit=3${cursor ? `&before=${cursor}` : ''}`, user);
      assert.equal(res.status, 200);
      seen.push(...res.body.activities.map((a) => a.id));
      cursor = res.body.next_cursor;
      pages += 1;
    } while (cursor);
    assert.equal(pages, 3);
    assert.equal(new Set(seen).size, 7);
    assert.deepEqual(seen, [...seen].sort((a, b) => b - a));
    for (const query of ['limit=0', 'limit=101', 'before=x', 'before=0']) {
      assert.equal((await api('get', `/leads/${lead.id}/activities?${query}`, user)).status, 400, query);
    }
  });

  test('history survives a reload: a fresh read returns what was written', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    await log(user, lead.id, { activity_type: 'whatsapp', notes: 'sent brochure' });
    await api('patch', `/leads/${lead.id}/stage`, user, { stage: 'contacted' });
    const fresh = await api('get', `/leads/${lead.id}`, await createUser({ role: 'accountant' }));
    assert.equal(fresh.body.lead.stage, 'contacted', 'another workspace sees the saved stage');
    assert.deepEqual(fresh.body.activities.map((a) => a.event_type), ['stage_changed', 'activity', 'created']);
  });
});
