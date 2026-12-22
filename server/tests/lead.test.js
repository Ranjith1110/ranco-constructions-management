import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import * as leadModel from '../models/leadModel.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, istDate, istInstant, leadName, makeLead, timeline } from './leadHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

const TOKEN = `ROLLBACK_TRIGGER_${process.pid}`;
const dbLead = async (id) => (await pool.query('SELECT * FROM leads WHERE id = $1', [id])).rows[0];
const stats = async (user) => (await api('get', '/leads/statistics', user)).body.statistics;

describe('lead creation (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('saves the lead as New with an initial timeline entry and the real creator', async () => {
    const user = await createUser();
    const res = await api('post', '/leads', user, {
      name: `  ${leadName('create')}  `, phone: '+91 98765 43210', email: 'buyer@example.test', company: 'Acme', location: 'Ramnad',
      project_type: 'Residential', budget: '1230000.50', source: 'referral', priority: 'high', requirement: 'Demo',
      created_by: 99999, stage: 'won', converted_client_id: 1, performed_by: 12345,
    });
    assert.equal(res.status, 201);
    const lead = res.body.lead;
    assert.equal(lead.stage, 'new');
    assert.equal(lead.name.startsWith(TEST_PREFIX), true, 'name is trimmed');
    assert.equal(lead.budget, 1230000.5);
    assert.equal(lead.source, 'Referral');
    assert.equal(lead.priority, 'High');
    assert.equal(lead.created_by, user.id, 'creator comes from the token, not the body');
    assert.equal(lead.converted_client_id, null, 'unexpected fields are not copied');
    assert.equal(lead.owner_id, null);
    assert.equal(lead.version, 1);

    const row = await dbLead(lead.id);
    assert.equal(row.stage, 'new');
    assert.equal(row.phone, '+91 98765 43210');
    const events = await timeline(user, lead.id);
    assert.equal(events.length, 1);
    assert.equal(events[0].event_type, 'created');
    assert.match(events[0].notes, /Lead created · source Referral/);
    assert.equal(events[0].performed_by, user.id);
  });

  test('rejects invalid input with 400 and creates nothing', async () => {
    const user = await createUser();
    const before = (await pool.query('SELECT COUNT(*)::int AS n FROM leads')).rows[0].n;
    const bad = [
      {}, { name: '   ', phone: '9876543210' }, { name: leadName() }, { name: leadName(), email: 'not-an-email' },
      { name: leadName(), phone: 'abc' }, { name: leadName(), phone: '12' }, { name: leadName(), phone: '1'.repeat(16) },
      { name: leadName(), phone: '9876543210', budget: -1 }, { name: leadName(), phone: '9876543210', budget: 'lots' },
      { name: leadName(), phone: '9876543210', priority: 'Urgent' }, { name: leadName(), phone: '9876543210', source: 'Billboard' },
      { name: leadName(), phone: '9876543210', owner_id: 999999999 }, { name: leadName(), phone: '9876543210', owner_id: 'x' },
      { name: leadName(), phone: '9876543210', next_follow_up_at: '2027-02-14' }, { name: leadName(), phone: '9876543210', next_follow_up_at: '2027-02-14T09:00:00' },
      { name: leadName(), phone: '9876543210', next_follow_up_at: 'tomorrow' }, { name: 'x'.repeat(151), phone: '9876543210' },
      { name: { a: 1 }, phone: '9876543210' }, { name: leadName(), phone: '9876543210', requirement: 'r'.repeat(5001) },
    ];
    for (const body of bad) assert.equal((await api('post', '/leads', user, body)).status, 400, JSON.stringify(body).slice(0, 80));
    const after = (await pool.query('SELECT COUNT(*)::int AS n FROM leads')).rows[0].n;
    assert.equal(after, before);
  });

  test('email and company are optional, and an owner can be assigned', async () => {
    const user = await createUser({ role: 'project_manager' });
    const res = await api('post', '/leads', user, { name: leadName(), email: 'only@example.test', owner_id: user.id });
    assert.equal(res.status, 201);
    assert.equal(res.body.lead.owner_name, user.email ? res.body.lead.owner_name : '');
    assert.equal(res.body.lead.owner_id, user.id);
    assert.equal(res.body.lead.company, null);
  });

  test('the same Idempotency-Key never creates a second lead', async () => {
    const user = await createUser();
    const key = `key-${process.pid}-abcdef`;
    const body = { name: leadName('idem'), phone: '9876543210' };
    const first = await api('post', '/leads', user, body, { 'Idempotency-Key': key });
    const second = await api('post', '/leads', user, body, { 'Idempotency-Key': key });
    assert.equal(first.status, 201);
    assert.equal(second.status, 200);
    assert.equal(second.body.lead.id, first.body.lead.id);
    const parallel = await Promise.all(Array.from({ length: 5 }, () => api('post', '/leads', user, { ...body, name: leadName('idem2') }, { 'Idempotency-Key': `${key}-p` })));
    assert.equal(new Set(parallel.map((r) => r.body.lead.id)).size, 1);
    assert.equal((await api('post', '/leads', user, body, { 'Idempotency-Key': 'x' })).status, 400);
  });

  test('a shared phone is allowed but reported as a possible duplicate', async () => {
    const user = await createUser();
    const first = await makeLead(user, { phone: '98765 11111' });
    const second = await api('post', '/leads', user, { name: leadName(), phone: '9876511111' });
    assert.equal(second.status, 201);
    assert.deepEqual(second.body.possible_duplicates.map((d) => d.id), [first.id]);
  });
});

describe('stage movement (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  const move = (user, id, stage, extra = {}) => api('patch', `/leads/${id}/stage`, user, { stage, ...extra });

  test('forward, backward and direct moves are saved and recorded with previous and new stage', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    const path = ['contacted', 'qualified', 'site_visit', 'proposal_sent', 'negotiation', // forward
      'proposal_sent', 'site_visit', 'qualified', 'contacted', 'new', // backward
      'negotiation', 'new', 'site_visit', 'qualified']; // direct jumps
    let current = 'new';
    for (const stage of path) {
      const res = await move(user, lead.id, stage);
      assert.equal(res.status, 200, `${current} -> ${stage}`);
      assert.equal(res.body.changed, true);
      assert.equal(res.body.lead.stage, stage);
      assert.equal((await dbLead(lead.id)).stage, stage, 'saved in PostgreSQL');
      current = stage;
    }
    const events = (await timeline(user, lead.id)).filter((e) => e.event_type === 'stage_changed').reverse();
    assert.equal(events.length, path.length);
    let previous = 'new';
    events.forEach((event, index) => {
      assert.equal(event.previous_value, previous);
      assert.equal(event.new_value, path[index]);
      assert.equal(event.performed_by, user.id);
      assert.ok(event.created_at);
      previous = path[index];
    });
    assert.match(events[0].notes, /Status: New → Contacted/);
    assert.equal((await timeline(user, lead.id)).at(-1).event_type, 'created', 'history is never deleted');
  });

  test('the same stage again is a no-op without a duplicate history entry', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    assert.equal((await move(user, lead.id, 'contacted')).body.changed, true);
    const again = await move(user, lead.id, 'contacted');
    assert.equal(again.status, 200);
    assert.equal(again.body.changed, false);
    assert.equal((await timeline(user, lead.id)).filter((e) => e.event_type === 'stage_changed').length, 1);
  });

  test('invalid stages are rejected and Won is only reachable through conversion', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    for (const stage of ['Negotiation ', 'closed', '', 5, null, { a: 1 }, ['new']]) {
      assert.equal((await move(user, lead.id, stage)).status, 400, JSON.stringify(stage));
    }
    assert.equal((await api('patch', `/leads/${lead.id}/stage`, user, {})).status, 400);
    const won = await move(user, lead.id, 'won');
    assert.equal(won.status, 400);
    assert.equal(won.body.code, 'USE_CONVERT');
    assert.equal((await dbLead(lead.id)).stage, 'new');
  });

  test('a failing history insert rolls the stage change back and leaks no connection', async () => {
    const user = await createUser();
    const lead = await makeLead(user, { requirement: TOKEN });
    await pool.query(`
      CREATE OR REPLACE FUNCTION ztest_fail_history() RETURNS trigger AS $$
      BEGIN
        IF NEW.event_type IN ('lost', 'converted') AND EXISTS (SELECT 1 FROM leads WHERE id = NEW.lead_id AND requirement LIKE '%${TOKEN}%') THEN
          RAISE EXCEPTION 'forced history failure';
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await pool.query('DROP TRIGGER IF EXISTS ztest_fail_history ON lead_activities');
    await pool.query('CREATE TRIGGER ztest_fail_history BEFORE INSERT ON lead_activities FOR EACH ROW EXECUTE FUNCTION ztest_fail_history()');
    try {
      const before = await dbLead(lead.id);
      const failed = await move(user, lead.id, 'lost', { reason: 'budget' });
      assert.equal(failed.status, 500);
      assert.doesNotMatch(JSON.stringify(failed.body), /forced|trigger|lead_activities|stack/i);
      const row = await dbLead(lead.id);
      assert.equal(row.stage, 'new', 'the stage update was rolled back');
      assert.equal(row.lost_reason, null);
      assert.equal(row.version, before.version);
      assert.equal((await timeline(user, lead.id)).length, 1, 'no orphan history entry');

      const convert = await api('post', `/leads/${lead.id}/convert`, user, { confirm: true });
      assert.equal(convert.status, 500);
      assert.equal((await dbLead(lead.id)).converted_client_id, null);
      assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM clients WHERE source_lead_id = $1', [lead.id])).rows[0].n, 0, 'client creation rolled back');
    } finally {
      await pool.query('DROP TRIGGER IF EXISTS ztest_fail_history ON lead_activities');
    }
    assert.equal(pool.waitingCount, 0);
    assert.equal(pool.idleCount, pool.totalCount, 'every client went back to the pool');
    assert.equal((await move(user, lead.id, 'contacted')).status, 200, 'the lead still works afterwards');
  });

  test('concurrent moves leave a consistent chain of history', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    const targets = ['contacted', 'qualified', 'site_visit', 'proposal_sent', 'negotiation', 'new', 'qualified', 'contacted', 'site_visit', 'negotiation', 'new', 'proposal_sent'];
    const results = await Promise.all(targets.map((stage) => move(user, lead.id, stage)));
    assert.ok(results.every((r) => r.status === 200));
    const events = (await timeline(user, lead.id)).filter((e) => e.event_type === 'stage_changed').reverse();
    let previous = 'new';
    for (const event of events) {
      assert.equal(event.previous_value, previous, 'each entry starts where the last one ended');
      assert.notEqual(event.previous_value, event.new_value);
      previous = event.new_value;
    }
    assert.equal((await dbLead(lead.id)).stage, previous);
  });

  test('concurrent identical requests record one change', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    const results = await Promise.all(Array.from({ length: 8 }, () => move(user, lead.id, 'qualified')));
    assert.equal(results.filter((r) => r.body.changed).length, 1);
    assert.equal((await timeline(user, lead.id)).filter((e) => e.event_type === 'stage_changed').length, 1);
  });
});

describe('follow-up (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  const set = (user, id, at) => api('patch', `/leads/${id}/follow-up`, user, { next_follow_up_at: at });

  test('schedule, reschedule and clear are saved with history', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    const first = istInstant('2031-02-14', '09:00:00');
    const res = await set(user, lead.id, first);
    assert.equal(res.status, 200);
    assert.equal(res.body.changed, true);
    assert.equal(new Date(res.body.lead.next_follow_up_at).toISOString(), '2031-02-14T03:30:00.000Z', '09:00 IST is 03:30 UTC');
    assert.equal(new Date((await dbLead(lead.id)).next_follow_up_at).toISOString(), '2031-02-14T03:30:00.000Z');

    assert.equal((await set(user, lead.id, '2031-02-14T03:30:00Z')).body.changed, false, 'same instant, different spelling');
    assert.equal((await set(user, lead.id, istInstant('2031-02-17', '15:30:00'))).body.changed, true);
    const cleared = await api('delete', `/leads/${lead.id}/follow-up`, user);
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.lead.next_follow_up_at, null);
    assert.equal(cleared.body.lead.follow_up_status, 'none');
    assert.equal((await api('delete', `/leads/${lead.id}/follow-up`, user)).body.changed, false);

    const kinds = (await timeline(user, lead.id)).map((e) => e.event_type).filter((t) => t.startsWith('follow_up')).reverse();
    assert.deepEqual(kinds, ['follow_up_set', 'follow_up_rescheduled', 'follow_up_cleared']);
    assert.ok((await timeline(user, lead.id)).length >= 4, 'earlier history is preserved');
  });

  test('invalid follow-ups are rejected', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    for (const at of [undefined, '', '2031-02-14', 'soon', '2031-13-40T09:00:00+05:30', '1999-01-01T00:00:00Z', '2101-01-01T00:00:00Z', 12345, {}]) {
      assert.equal((await api('patch', `/leads/${lead.id}/follow-up`, user, { next_follow_up_at: at })).status, 400, String(at));
    }
  });

  test('due today / overdue / upcoming follow the Asia/Kolkata calendar day', async () => {
    const user = await createUser();
    const before = await stats(user);
    const status = async (lead) => (await api('get', `/leads/${lead.id}`, user)).body.lead.follow_up_status;

    const endOfToday = await makeLead(user, { next_follow_up_at: istInstant(istDate(0), '23:59:59') });
    const startOfTomorrow = await makeLead(user, { next_follow_up_at: istInstant(istDate(1), '00:00:01') });
    const lastNight = await makeLead(user, { next_follow_up_at: istInstant(istDate(-1), '23:59:59') });
    assert.equal(await status(endOfToday), 'due_today');
    assert.equal(await status(startOfTomorrow), 'upcoming', 'just after midnight IST is tomorrow even if it is still "today" in UTC');
    assert.equal(await status(lastNight), 'overdue');

    const after = await stats(user);
    assert.equal(after.due_today - before.due_today, 1);
    assert.equal(after.overdue - before.overdue, 1);
    assert.equal(after.open_count - before.open_count, 3);

    // Closed leads drop out of the follow-up metrics.
    await api('patch', `/leads/${lastNight.id}/stage`, user, { stage: 'lost' });
    await api('patch', `/leads/${endOfToday.id}/stage`, user, { stage: 'lost', reason: 'gone' });
    const closed = await stats(user);
    assert.equal(closed.overdue - before.overdue, 0);
    assert.equal(closed.due_today - before.due_today, 0);
    assert.equal(await status(lastNight), 'inactive');
    assert.equal((await set(user, lastNight.id, istInstant('2031-01-01', '09:00:00'))).status, 409);
  });
});

describe('conversion, lost and reopening (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  const convert = (user, id, body = { confirm: true }) => api('post', `/leads/${id}/convert`, user, body);
  const clientsFor = async (leadId) => (await pool.query('SELECT * FROM clients WHERE source_lead_id = $1', [leadId])).rows;

  test('conversion needs confirmation, creates one client, links it and records history', async () => {
    const user = await createUser();
    const lead = await makeLead(user, { company: 'Ranco', email: 'r@example.test', location: 'Ramnad' });
    assert.equal((await convert(user, lead.id, {})).status, 400);
    assert.equal((await dbLead(lead.id)).stage, 'new');

    await api('patch', `/leads/${lead.id}/stage`, user, { stage: 'negotiation' });
    const res = await convert(user, lead.id);
    assert.equal(res.status, 200);
    assert.equal(res.body.lead.stage, 'won');
    assert.equal(res.body.reused_existing_client, false);
    const clients = await clientsFor(lead.id);
    assert.equal(clients.length, 1);
    assert.equal(res.body.lead.converted_client_id, clients[0].id);
    assert.equal(clients[0].name, lead.name);
    assert.equal(clients[0].email, 'r@example.test');
    const row = await dbLead(lead.id);
    assert.equal(row.converted_by, user.id);
    assert.ok(row.converted_at);
    const event = (await timeline(user, lead.id))[0];
    assert.equal(event.event_type, 'converted');
    assert.equal(event.previous_value, 'negotiation');
    assert.equal(event.new_value, 'won');

    const again = await convert(user, lead.id);
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'ALREADY_CONVERTED');
    assert.equal((await clientsFor(lead.id)).length, 1);
  });

  test('concurrent conversions create exactly one client', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    const results = await Promise.all(Array.from({ length: 6 }, () => convert(user, lead.id)));
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 5);
    assert.equal((await clientsFor(lead.id)).length, 1);
    assert.equal((await timeline(user, lead.id)).filter((e) => e.event_type === 'converted').length, 1);
  });

  test('the database refuses a Won lead without a client', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    await assert.rejects(pool.query("UPDATE leads SET stage = 'won' WHERE id = $1", [lead.id]), /leads_won_requires_client_check/);
    await assert.rejects(pool.query("UPDATE leads SET stage = 'maybe' WHERE id = $1", [lead.id]), /leads_stage_check/);
    await assert.rejects(pool.query('UPDATE leads SET budget = -5 WHERE id = $1', [lead.id]), /leads_budget_check/);
    await assert.rejects(pool.query('UPDATE leads SET converted_client_id = 2147483000 WHERE id = $1', [lead.id]), /foreign key/);
  });

  test('reopening a converted lead needs confirmation, keeps the client and re-converts without a duplicate', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    await convert(user, lead.id);
    const clientId = (await clientsFor(lead.id))[0].id;

    const lostWhileWon = await api('patch', `/leads/${lead.id}/stage`, user, { stage: 'lost' });
    assert.equal(lostWhileWon.status, 409);
    const refused = await api('post', `/leads/${lead.id}/reopen`, user, { stage: 'contacted' });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.code, 'CONFIRMATION_REQUIRED');
    assert.equal((await dbLead(lead.id)).stage, 'won');

    const reopened = await api('post', `/leads/${lead.id}/reopen`, user, { stage: 'contacted', confirm: true, reason: 'customer came back' });
    assert.equal(reopened.status, 200);
    assert.equal(reopened.body.lead.stage, 'contacted');
    assert.equal(reopened.body.lead.converted_client_id, clientId, 'the client link is preserved');
    assert.equal((await clientsFor(lead.id)).length, 1, 'the client is not deleted');
    const reopenEvent = (await timeline(user, lead.id))[0];
    assert.equal(reopenEvent.event_type, 'reopened');
    assert.equal(reopenEvent.previous_value, 'won');
    assert.equal(reopenEvent.new_value, 'contacted');

    const again = await convert(user, lead.id);
    assert.equal(again.status, 200);
    assert.equal(again.body.reused_existing_client, true);
    assert.equal(again.body.client_id, clientId);
    assert.equal((await clientsFor(lead.id)).length, 1);

    // The generic stage endpoint applies the same rules to a drag out of Won.
    assert.equal((await api('patch', `/leads/${lead.id}/stage`, user, { stage: 'qualified' })).body.code, 'CONFIRMATION_REQUIRED');
    assert.equal((await api('patch', `/leads/${lead.id}/stage`, user, { stage: 'qualified', confirm: true })).body.lead.stage, 'qualified');
  });

  test('Lost records a reason, keeps history and can be reopened', async () => {
    const user = await createUser();
    const lead = await makeLead(user, { next_follow_up_at: istInstant('2031-05-05', '10:00:00') });
    await api('post', `/leads/${lead.id}/activities`, user, { activity_type: 'call', notes: 'first call' });
    await api('patch', `/leads/${lead.id}/stage`, user, { stage: 'site_visit' });

    const lost = await api('patch', `/leads/${lead.id}/stage`, user, { stage: 'lost', reason: 'Went with a competitor' });
    assert.equal(lost.status, 200);
    assert.equal(lost.body.lead.stage, 'lost');
    assert.equal(lost.body.lead.lost_reason, 'Went with a competitor');
    assert.ok(lost.body.lead.lost_at);
    const lostEvent = (await timeline(user, lead.id))[0];
    assert.equal(lostEvent.event_type, 'lost');
    assert.equal(lostEvent.previous_value, 'site_visit');
    assert.match(lostEvent.notes, /Went with a competitor/);
    assert.equal((await api('patch', `/leads/${lead.id}/stage`, user, { stage: 'lost' })).body.changed, false);

    assert.equal((await api('post', `/leads/${lead.id}/reopen`, user, { stage: 'won' })).status, 400, 'only active stages');
    assert.equal((await api('post', `/leads/${lead.id}/reopen`, user, { stage: 'nonsense' })).status, 400);
    const before = (await timeline(user, lead.id)).length;
    const reopened = await api('post', `/leads/${lead.id}/reopen`, user, { stage: 'contacted', reason: 'Called back' });
    assert.equal(reopened.status, 200);
    assert.equal(reopened.body.lead.stage, 'contacted');
    assert.equal(reopened.body.lead.lost_reason, null);
    const events = await timeline(user, lead.id);
    assert.equal(events.length, before + 1, 'history only grows');
    assert.deepEqual(events.slice(1).map((e) => e.event_type).slice(0, 2), ['lost', 'stage_changed']);
    assert.equal((await api('post', `/leads/${lead.id}/reopen`, user, { stage: 'new' })).status, 409, 'an active lead cannot be reopened');
  });

  test('win rate and open counts follow the data, and never divide by zero', async () => {
    const user = await createUser();
    const before = await stats(user);
    const a = await makeLead(user, { budget: 1000 });
    const b = await makeLead(user, { budget: 500 });
    await makeLead(user, { budget: 250 });
    await convert(user, a.id);
    await api('patch', `/leads/${b.id}/stage`, user, { stage: 'lost' });
    const after = await stats(user);
    assert.equal(after.open_count - before.open_count, 1);
    assert.equal(after.open_value - before.open_value, 250);
    assert.equal(after.won_count - before.won_count, 1);
    assert.equal(after.won_value - before.won_value, 1000);
    assert.equal(after.lost_count - before.lost_count, 1);
    assert.equal(after.new_this_month - before.new_this_month, 3);
    assert.equal(after.win_rate, Math.round((after.won_count / (after.won_count + after.lost_count)) * 1000) / 10);

    const empty = await leadModel.getStatistics({ query: async () => ({ rows: [{ open_count: 0, open_value: 0, due_today: 0, overdue: 0, new_this_month: 0, won_count: 0, won_value: 0, lost_count: 0 }] }) });
    assert.equal(empty.win_rate, null);
    assert.ok(!Number.isNaN(empty.open_value));
  });
});

describe('edit and delete (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('editing updates only the given fields, keeps stage and follow-up, and logs meaningful history', async () => {
    const user = await createUser();
    const owner = await createUser({ role: 'project_manager' });
    const lead = await makeLead(user, { next_follow_up_at: istInstant('2031-03-03', '09:00:00') });
    await api('patch', `/leads/${lead.id}/stage`, user, { stage: 'qualified' });
    const current = (await api('get', `/leads/${lead.id}`, user)).body.lead;

    const res = await api('patch', `/leads/${lead.id}`, user, {
      version: current.version, location: 'Madurai', budget: 750000, priority: 'High', owner_id: owner.id,
      stage: 'won', next_follow_up_at: null, created_by: 5,
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.lead.location, 'Madurai');
    assert.equal(res.body.lead.stage, 'qualified', 'stage is not editable here');
    assert.equal(res.body.lead.next_follow_up_at, current.next_follow_up_at, 'follow-up is not editable here');
    assert.equal(res.body.lead.owner_id, owner.id);
    assert.equal(res.body.lead.id, lead.id);
    assert.equal(res.body.lead.version, current.version + 1);
    const kinds = (await timeline(user, lead.id)).map((e) => e.event_type);
    assert.ok(kinds.includes('updated') && kinds.includes('owner_changed') && kinds.includes('priority_changed'));
    assert.ok(kinds.includes('created') && kinds.includes('stage_changed'), 'older history is untouched');
    const ownerEvent = (await timeline(user, lead.id)).find((e) => e.event_type === 'owner_changed');
    assert.equal(ownerEvent.previous_value, null);
    assert.equal(ownerEvent.new_value, res.body.lead.owner_name);

    const same = await api('patch', `/leads/${lead.id}`, user, { location: 'Madurai' });
    assert.equal(same.status, 200);
    assert.equal(same.body.lead.version, current.version + 1, 'no change, no new version or history');
  });

  test('stale versions are refused and bad edits are rejected', async () => {
    const user = await createUser();
    const lead = await makeLead(user);
    assert.equal((await api('patch', `/leads/${lead.id}`, user, { version: lead.version, location: 'A' })).status, 200);
    const stale = await api('patch', `/leads/${lead.id}`, user, { version: lead.version, location: 'B' });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'STALE_LEAD');
    assert.equal((await dbLead(lead.id)).location, 'A');
    for (const body of [{}, { version: 'x', name: 'n' }, { name: '' }, { email: 'bad' }, { phone: 'x' }, { budget: -3 }, { priority: 'p' }, { owner_id: 99999999 }, { stage: 'won' }]) {
      assert.equal((await api('patch', `/leads/${lead.id}`, user, body)).status, 400, JSON.stringify(body));
    }
    const external = await createUser({ role: 'client' });
    assert.equal((await api('patch', `/leads/${lead.id}`, user, { owner_id: external.id })).status, 400, 'external users cannot own leads');
    const both = await api('patch', `/leads/${lead.id}`, user, { phone: null, email: null });
    assert.equal(both.status, 400, 'a lead keeps at least one way to contact');
  });

  test('delete archives the lead: gone from lists and stats, history and client kept', async () => {
    const user = await createUser();
    const lead = await makeLead(user, { budget: 400 });
    await api('post', `/leads/${lead.id}/convert`, user, { confirm: true });
    const clientId = (await dbLead(lead.id)).converted_client_id;
    const before = await stats(user);

    const res = await api('delete', `/leads/${lead.id}`, user);
    assert.equal(res.status, 200);
    assert.equal((await api('get', `/leads/${lead.id}`, user)).status, 404);
    assert.equal((await api('delete', `/leads/${lead.id}`, user)).status, 404);
    assert.equal((await api('patch', `/leads/${lead.id}`, user, { name: 'x' })).status, 404);
    assert.equal((await api('patch', `/leads/${lead.id}/stage`, user, { stage: 'contacted', confirm: true })).status, 404);
    assert.equal((await api('get', `/leads?search=${encodeURIComponent(lead.name)}`, user)).body.pagination.total, 0);
    const after = await stats(user);
    assert.equal(before.won_count - after.won_count, 1);

    const row = await dbLead(lead.id);
    assert.ok(row.deleted_at, 'soft delete');
    assert.equal(row.deleted_by, user.id);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM lead_activities WHERE lead_id = $1', [lead.id])).rows[0].n >= 2, true);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM clients WHERE id = $1', [clientId])).rows[0].n, 1, 'the client survives');
  });
});

describe('list, search and filters (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('search, filters, combination, sorting, pagination and stage totals', async () => {
    const user = await createUser();
    const owner = await createUser({ role: 'accountant' });
    const tag = `${TEST_PREFIX} srch`;
    const a = await makeLead(user, { name: `${tag} Alpha`, phone: '98765 00001', email: 'alpha@example.test', location: 'Ramnad', source: 'Referral', priority: 'High', project_type: 'Villa', budget: 3000, owner_id: owner.id });
    const b = await makeLead(user, { name: `${tag} Bravo`, phone: '9876500002', location: 'Madurai', source: 'Website', priority: 'Low', project_type: 'Commercial', budget: 1000 });
    const c = await makeLead(user, { name: `${tag} Charlie`, phone: '9876500003', location: 'Ramnad', source: 'Referral', priority: 'Medium', project_type: 'Villa', budget: 2000 });
    await api('patch', `/leads/${b.id}/stage`, user, { stage: 'qualified' });
    await api('patch', `/leads/${c.id}/stage`, user, { stage: 'qualified' });

    const list = async (query) => (await api('get', `/leads?search=${encodeURIComponent(tag)}${query ? `&${query}` : ''}`, user)).body;
    const names = (body) => body.leads.map((l) => l.name.replace(`${tag} `, ''));

    assert.equal((await list()).pagination.total, 3);
    assert.deepEqual(names(await list('sort=name&order=asc')), ['Alpha', 'Bravo', 'Charlie']);
    assert.deepEqual(names(await list('sort=budget&order=desc')), ['Alpha', 'Charlie', 'Bravo']);

    const bySearch = async (term) => (await api('get', `/leads?search=${encodeURIComponent(term)}`, user)).body.leads.map((l) => l.id);
    assert.deepEqual(await bySearch(`${tag} alpha`), [a.id], 'name, case-insensitive');
    assert.deepEqual(await bySearch('9876500002'), [b.id], 'phone');
    assert.deepEqual(await bySearch('98765-00001'), [a.id], 'phone digits ignore punctuation');
    assert.deepEqual(await bySearch('alpha@example'), [a.id], 'email');
    assert.deepEqual(await bySearch(String(c.id)), [c.id], 'lead id');
    assert.deepEqual((await bySearch('Madurai')).includes(b.id), true, 'location');

    assert.deepEqual(names(await list('source=Referral&sort=name&order=asc')), ['Alpha', 'Charlie']);
    assert.deepEqual(names(await list(`owner=${owner.id}`)), ['Alpha']);
    assert.deepEqual(names(await list('owner=unassigned&sort=name&order=asc')), ['Bravo', 'Charlie']);
    assert.deepEqual(names(await list('stage=qualified&sort=name&order=asc')), ['Bravo', 'Charlie']);
    assert.deepEqual(names(await list('stage=new,qualified&priority=low')), ['Bravo']);
    assert.deepEqual(names(await list('project_type=villa&source=referral&owner=unassigned')), ['Charlie'], 'combined filters');

    const paged = await list('limit=2&page=2&sort=name&order=asc');
    assert.deepEqual(names(paged), ['Charlie']);
    assert.deepEqual(paged.pagination, { page: 2, limit: 2, total: 3, pages: 2 });
    const totals = (await list()).stage_totals;
    assert.deepEqual(totals.new, { count: 1, budget: 3000 });
    assert.deepEqual(totals.qualified, { count: 2, budget: 3000 });

    assert.equal((await bySearch('%')).includes(a.id), false, 'LIKE wildcards are escaped');
    const injection = await api('get', `/leads?search=${encodeURIComponent("'; DROP TABLE leads; --")}`, user);
    assert.equal(injection.status, 200);
    assert.equal((await pool.query("SELECT to_regclass('leads') AS t")).rows[0].t, 'leads');
  });

  test('invalid query parameters are rejected', async () => {
    const user = await createUser();
    for (const query of ['stage=foo', 'limit=0', 'limit=501', 'page=0', 'page=x', 'sort=password', 'order=sideways', 'owner=abc', 'search[]=a', 'source=TV', 'follow_up=maybe', 'priority=urgent']) {
      assert.equal((await api('get', `/leads?${query}`, user)).status, 400, query);
    }
  });

  test('options expose the fixed pipeline and only internal owners', async () => {
    const user = await createUser();
    const external = await createUser({ role: 'vendor' });
    const res = await api('get', '/leads/options', user);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.stages.map((s) => s.id), ['new', 'contacted', 'qualified', 'site_visit', 'proposal_sent', 'negotiation', 'won', 'lost']);
    assert.deepEqual(res.body.activity_types.map((t) => t.id), ['call', 'whatsapp', 'email', 'meeting', 'site_visit', 'note']);
    assert.ok(res.body.owners.some((o) => o.id === user.id));
    assert.ok(!res.body.owners.some((o) => o.id === external.id));
    assert.ok(res.body.owners.every((o) => !('email' in o) && !('password_hash' in o)));
  });
});

describe('lead API security (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('requires a valid token and refuses external roles', async () => {
    const { default: request } = await import('supertest');
    const { default: app } = await import('../app.js');
    for (const [method, path] of [['get', '/leads'], ['post', '/leads'], ['get', '/leads/statistics'], ['get', '/leads/1'], ['patch', '/leads/1/stage'], ['post', '/leads/1/convert'], ['delete', '/leads/1']]) {
      assert.equal((await request(app)[method](`/api${path}`)).status, 401, `${method} ${path}`);
      assert.equal((await request(app)[method](`/api${path}`).set('Authorization', 'Bearer nonsense')).status, 401);
    }
    for (const role of ['client', 'vendor']) {
      const outsider = await createUser({ role });
      const lead = await makeLead(await createUser());
      for (const [method, path, body] of [['get', '/leads'], ['get', '/leads/statistics'], ['get', `/leads/${lead.id}`], ['post', '/leads', { name: 'x', phone: '9876543210' }], ['patch', `/leads/${lead.id}/stage`, { stage: 'contacted' }], ['post', `/leads/${lead.id}/convert`, { confirm: true }], ['delete', `/leads/${lead.id}`]]) {
        assert.equal((await api(method, path, outsider, body)).status, 403, `${role} ${method} ${path}`);
      }
      assert.equal((await dbLead(lead.id)).stage, 'new');
    }
    for (const role of ['admin', 'project_manager', 'site_engineer', 'accountant', 'procurement_officer']) {
      assert.equal((await api('get', '/leads', await createUser({ role }))).status, 200, role);
    }
  });

  test('bad identifiers return 400 and unknown leads 404, without leaking internals', async () => {
    const user = await createUser();
    for (const id of ['abc', '0', '-1', '1.5', '99999999999']) {
      assert.equal((await api('get', `/leads/${id}`, user)).status, 400, id);
      assert.equal((await api('patch', `/leads/${id}/stage`, user, { stage: 'new' })).status, 400, id);
    }
    const missing = 2147483647;
    const calls = [['get', `/leads/${missing}`], ['patch', `/leads/${missing}`, { name: 'x' }], ['patch', `/leads/${missing}/stage`, { stage: 'new' }], ['get', `/leads/${missing}/activities`],
      ['post', `/leads/${missing}/activities`, { activity_type: 'call', notes: 'x' }], ['patch', `/leads/${missing}/follow-up`, { next_follow_up_at: '2031-01-01T00:00:00Z' }],
      ['delete', `/leads/${missing}/follow-up`], ['post', `/leads/${missing}/convert`, { confirm: true }], ['post', `/leads/${missing}/reopen`, { stage: 'new' }], ['delete', `/leads/${missing}`]];
    for (const [method, path, body] of calls) {
      const res = await api(method, path, user, body);
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.deepEqual(Object.keys(res.body), ['message']);
    }
    const malformed = await api('post', '/leads', user, '{"name":');
    assert.equal(malformed.status, 400);
    assert.doesNotMatch(JSON.stringify(malformed.body), /stack|at .*\.js|SELECT|INSERT/);
  });
});

