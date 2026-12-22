import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { cleanup, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';
import { today } from '../services/projectValidation.js';

after(async () => {
  await cleanup();
  await closePool();
});

const day = (offset) => today(offset);
let seq = 0;
const phoneNo = () => `9${String(Date.now()).slice(-6)}${String((seq += 1)).padStart(3, '0')}`;
const setup = async (extra = {}) => {
  const staff = await makeStaff();
  const { project, phases } = await makeProject(staff.admin, { budget: 1000000, site_engineer_id: staff.engineer.id, ...extra });
  const category = (await api('post', '/labour/categories', staff.admin, { name: `${TEST_PREFIX} Mason ${(seq += 1)}` })).body.category;
  return { ...staff, project, phases, category, base: `/projects/${project.id}/labour` };
};
const addWorker = async (ctx, extra = {}) => api('post', ctx.base, ctx.admin, { name: `${TEST_PREFIX} Worker ${(seq += 1)}`, phone: phoneNo(), category_id: ctx.category.id, joining_date: day(-10), daily_wage: 1000, ...extra });
const mark = (ctx, user, aid, date, status) => api('put', `${ctx.base}/attendance`, user, { entries: [{ assignment_id: aid, work_date: date, status }] });
const pay = (ctx, user, aid, body, key) => api('post', `${ctx.base}/${aid}/payments`, user, { payment_mode: 'Cash', ...body }, key ? { 'Idempotency-Key': key } : {});
const report = async (ctx, query = '') => (await api('get', `${ctx.base}/cost-report${query}`, ctx.admin)).body;
const row = async (ctx, aid, query = '') => (await report(ctx, query)).rows.find((r) => r.assignment_id === aid);
const ledger = async (projectId) => (await pool.query("SELECT entry_type, category, amount, source_module, voucher_no FROM project_finance WHERE project_id = $1 AND source_module = 'labour_payment' ORDER BY id", [projectId])).rows;

describe('labour (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('categories: unique ignoring case and spacing; reusable; only managers create', async () => {
    const { admin, pm, engineer, accountant } = await makeStaff();
    const name = `${TEST_PREFIX} Carpenter ${(seq += 1)}`;
    assert.equal((await api('post', '/labour/categories', admin, { name })).status, 201);
    assert.equal((await api('post', '/labour/categories', pm, { name: `  ${name.toUpperCase()}  ` })).status, 409);
    assert.equal((await api('post', '/labour/categories', pm, { name: name.replace(' ', '   ') })).status, 409, 'inner spaces collapse');
    assert.equal((await api('post', '/labour/categories', admin, { name: '' })).status, 400);
    assert.equal((await api('post', '/labour/categories', admin, { name: 'x', default_wage_type: 'monthly' })).status, 400, 'unsupported wage type');
    assert.equal((await api('post', '/labour/categories', engineer, { name: `${TEST_PREFIX} nope` })).status, 403);
    assert.equal((await api('post', '/labour/categories', accountant, { name: `${TEST_PREFIX} nope` })).status, 403);
    assert.ok((await api('get', '/labour/categories', engineer)).body.categories.some((c) => c.name === name));
  });

  test('add labour: separate from users, validated, reused by phone, attributed, visible in register', async () => {
    const ctx = await setup();
    const usersBefore = (await pool.query('SELECT COUNT(*)::int AS n FROM users')).rows[0].n;
    const phone = phoneNo();
    const res = await api('post', ctx.base, ctx.pm, { name: `${TEST_PREFIX} Ravi`, phone, category_id: ctx.category.id, joining_date: day(-3), daily_wage: '1000' });
    assert.equal(res.status, 201);
    assert.equal(res.body.worker.daily_wage, 1000);
    assert.equal(res.body.worker.status, 'active');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM users')).rows[0].n, usersBefore, 'no login account is created');
    assert.equal((await pool.query('SELECT created_by FROM project_labour_assignments WHERE id = $1', [res.body.worker.id])).rows[0].created_by, ctx.pm.id);
    for (const bad of [{ name: '' }, { daily_wage: 0 }, { daily_wage: 'abc' }, { daily_wage: -5 }, { phone: '12ab' }, { joining_date: 'tomorrow' }, { category_id: 999999999 }, { wage_type: 'hourly' }, { joining_date: day(90) }]) {
      assert.equal((await addWorker(ctx, bad)).status, 400, JSON.stringify(bad));
    }
    assert.equal((await api('post', ctx.base, ctx.pm, { name: `${TEST_PREFIX} Ravi`, phone, joining_date: day(-1), daily_wage: 900 })).status, 409, 'already assigned to this project');
    assert.equal((await api('post', ctx.base, ctx.pm, { name: `${TEST_PREFIX} Someone Else`, phone, joining_date: day(-1), daily_wage: 900 })).status, 409, 'phone belongs to another worker');
    // same person on a second project reuses the worker identity
    const other = await makeProject(ctx.admin, { budget: 1 });
    const again = await api('post', `/projects/${other.project.id}/labour`, ctx.admin, { name: `${TEST_PREFIX} Ravi`, phone, joining_date: day(-1), daily_wage: 1100 });
    assert.equal(again.status, 201);
    assert.equal(again.body.worker.worker_id, res.body.worker.worker_id);
    assert.equal(await addWorker({ ...ctx, base: ctx.base }, {}).then((r) => r.status), 201);
    const key = { 'Idempotency-Key': 'labour-add-key-1' };
    const body = { name: `${TEST_PREFIX} NoPhone`, joining_date: day(-1), daily_wage: 800 };
    assert.equal((await api('post', ctx.base, ctx.admin, body, key)).status, 201);
    assert.equal((await api('post', ctx.base, ctx.admin, body, key)).status, 200, 'double submit creates one worker');
    const list = (await api('get', ctx.base, ctx.admin)).body;
    assert.equal(list.workers.filter((w) => w.name.endsWith('NoPhone')).length, 1);
    assert.equal((await api('get', `${ctx.base}?search=${phone.slice(0, 6)}`, ctx.admin)).body.workers.length >= 1, true, 'search by phone');
    assert.equal((await api('post', ctx.base, ctx.engineer, body)).status, 403);
    assert.equal((await api('get', ctx.base, ctx.engineer)).body.workers[0].daily_wage, undefined, 'engineers do not see wages');
    assert.equal((await api('get', ctx.base, ctx.client)).status, 403);
  });

  test('attendance: P / half / absent / leave, no unmarked-as-present, joining date, future, cross-project duplicates, 7-day rule, history', async () => {
    const ctx = await setup();
    const w = (await addWorker(ctx, { joining_date: day(-4), daily_wage: 1000 })).body.worker;
    assert.equal((await mark(ctx, ctx.engineer, w.id, day(0), 'present')).status, 200);
    assert.equal((await mark(ctx, ctx.engineer, w.id, day(-1), 'half')).status, 200);
    assert.equal((await mark(ctx, ctx.engineer, w.id, day(-2), 'absent')).status, 200);
    assert.equal((await mark(ctx, ctx.engineer, w.id, day(-3), 'leave')).status, 200);
    const r = await row(ctx, w.id);
    assert.deepEqual([r.full_days, r.half_days, r.absent_days, r.leave_days, r.payable_days, r.earned], [1, 1, 1, 1, 1.5, 1500]);
    const att = (await api('get', `${ctx.base}/attendance`, ctx.engineer)).body;
    assert.equal(att.today, day(0));
    assert.equal(att.days.length, 7);
    assert.deepEqual(att.workers[0].marks, { [day(0)]: 'present', [day(-1)]: 'half', [day(-2)]: 'absent', [day(-3)]: 'leave' });
    assert.equal(att.workers[0].marks[day(-4)], undefined, 'unmarked stays unmarked, never present');
    const fresh = (await addWorker(ctx, { joining_date: day(-2) })).body.worker;
    assert.equal((await api('get', `${ctx.base}/attendance`, ctx.engineer)).body.summary.unmarked >= 1, true);
    assert.equal((await mark(ctx, ctx.engineer, fresh.id, day(-3), 'present')).status, 400, 'before joining');
    assert.equal((await mark(ctx, ctx.engineer, w.id, day(1), 'present')).status, 400, 'future');
    assert.equal((await mark(ctx, ctx.engineer, w.id, day(0), 'maybe')).status, 400);
    assert.equal((await mark(ctx, ctx.otherEngineer, w.id, day(0), 'present')).status, 404, 'engineer of another project');
    assert.equal((await mark(ctx, ctx.accountant, w.id, day(0), 'present')).status, 403);
    // correction: half -> present changes earnings, keeps history
    assert.equal((await mark(ctx, ctx.engineer, w.id, day(-1), 'present')).status, 200);
    assert.equal((await row(ctx, w.id)).earned, 2000);
    const hist = (await pool.query('SELECT old_status, new_status, old_earned, new_earned FROM labour_attendance_history h JOIN labour_attendance a ON a.id = h.attendance_id WHERE a.assignment_id = $1 AND a.work_date = $2 ORDER BY h.id', [w.id, day(-1)])).rows;
    assert.deepEqual(hist.map((h) => [h.old_status, h.new_status, h.old_earned, h.new_earned]), [[null, 'half', null, '500.00'], ['half', 'present', '500.00', '1000.00']]);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM labour_attendance WHERE assignment_id = $1 AND work_date = $2', [w.id, day(-1)])).rows[0].n, 1, 'one row per worker and day');
    // the same worker on another project the same day cannot earn twice
    const other = await makeProject(ctx.admin, { budget: 1, site_engineer_id: ctx.engineer.id });
    const phone = (await pool.query('SELECT phone FROM labour_workers WHERE id = $1', [w.worker_id])).rows[0].phone;
    const second = await api('post', `/projects/${other.project.id}/labour`, ctx.admin, { name: (await pool.query('SELECT name FROM labour_workers WHERE id = $1', [w.worker_id])).rows[0].name, phone, joining_date: day(-4), daily_wage: 1000 });
    assert.equal(second.status, 201);
    const dup = await api('put', `/projects/${other.project.id}/labour/attendance`, ctx.admin, { entries: [{ assignment_id: second.body.worker.id, work_date: day(0), status: 'present' }] });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'DUPLICATE_ATTENDANCE');
    // concurrent marking: exactly one row
    const racer = (await addWorker(ctx, { joining_date: day(-1) })).body.worker;
    const results = await Promise.all([1, 2, 3, 4].map(() => mark(ctx, ctx.admin, racer.id, day(0), 'present')));
    assert.ok(results.every((x) => [200, 409].includes(x.status)));
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM labour_attendance WHERE assignment_id = $1', [racer.id])).rows[0].n, 1);
    // engineers cannot touch history older than a week; managers can (down to the joining date)
    const old = (await addWorker(ctx, { joining_date: day(-30) })).body.worker;
    assert.equal((await mark(ctx, ctx.engineer, old.id, day(-20), 'present')).status, 403);
    assert.equal((await mark(ctx, ctx.pm, old.id, day(-20), 'present')).status, 200);
  });

  test('wages: effective-dated rates keep history; half day is exactly half; the Mon-Fri example totals 3,000', async () => {
    const ctx = await setup();
    const w = (await addWorker(ctx, { joining_date: day(-6), daily_wage: 1000 })).body.worker;
    const week = [['present', -5], ['half', -4], ['present', -3], ['absent', -2], ['half', -1]];
    for (const [status, offset] of week) assert.equal((await mark(ctx, ctx.engineer, w.id, day(offset), status)).status, 200);
    assert.equal((await row(ctx, w.id)).earned, 3000);
    assert.equal((await row(ctx, w.id)).payable_days, 3);
    // raise to 1200 from today: previous days stay at 1000, new day uses 1200
    assert.equal((await api('patch', `${ctx.base}/${w.id}`, ctx.pm, { daily_wage: 1200 })).status, 200);
    assert.equal((await row(ctx, w.id)).earned, 3000, 'earlier earnings are not recalculated');
    assert.equal((await mark(ctx, ctx.engineer, w.id, day(0), 'present')).status, 200);
    assert.equal((await row(ctx, w.id)).earned, 4200);
    assert.equal((await mark(ctx, ctx.engineer, w.id, day(0), 'half')).status, 200);
    assert.equal((await row(ctx, w.id)).earned, 3600, 'correction keeps the rate of that day');
    assert.equal((await pool.query("SELECT daily_wage FROM labour_attendance WHERE assignment_id = $1 AND work_date = $2", [w.id, day(-5)])).rows[0].daily_wage, '1000.00');
    // a backdated rate applies to days recorded afterwards only
    const w2 = (await addWorker(ctx, { joining_date: day(-6), daily_wage: 1000 })).body.worker;
    await api('patch', `${ctx.base}/${w2.id}`, ctx.pm, { daily_wage: 1500, wage_effective_from: day(-3) });
    await mark(ctx, ctx.engineer, w2.id, day(-5), 'present');
    await mark(ctx, ctx.engineer, w2.id, day(-2), 'present');
    assert.equal((await row(ctx, w2.id)).earned, 2500);
    assert.equal((await api('patch', `${ctx.base}/${w2.id}`, ctx.pm, { daily_wage: 10, wage_effective_from: day(-30) })).status, 400, 'before joining');
    assert.equal((await api('patch', `${ctx.base}/${w2.id}`, ctx.engineer, { daily_wage: 10 })).status, 403);
    // odd paise: half of 1000.01 rounds to the nearest paisa, never a float
    const w3 = (await addWorker(ctx, { joining_date: day(-1), daily_wage: '1000.01' })).body.worker;
    await mark(ctx, ctx.engineer, w3.id, day(0), 'half');
    assert.equal((await pool.query('SELECT earned FROM labour_attendance WHERE assignment_id = $1', [w3.id])).rows[0].earned, '500.01');
  });

  test('payments: partial, full, advance, exact balances, one ledger entry each, overpayment and concurrency guarded', async () => {
    const ctx = await setup();
    const w = (await addWorker(ctx, { joining_date: day(-3), daily_wage: 1000 })).body.worker;
    await mark(ctx, ctx.engineer, w.id, day(-1), 'present');
    await mark(ctx, ctx.engineer, w.id, day(0), 'half');
    assert.equal((await row(ctx, w.id)).earned, 1500);
    assert.equal((await pay(ctx, ctx.pm, w.id, { payment_type: 'partial', amount: 100 })).status, 403, 'managers do not pay');
    assert.equal((await pay(ctx, ctx.engineer, w.id, { payment_type: 'partial', amount: 100 })).status, 403);
    assert.equal((await pay(ctx, ctx.accountant, w.id, { payment_type: 'partial', amount: 1501 })).status, 422, 'above due');
    assert.equal((await pay(ctx, ctx.accountant, w.id, { payment_type: 'partial', amount: 0 })).status, 400);
    assert.equal((await pay(ctx, ctx.accountant, w.id, { payment_type: 'advance', amount: 100 })).status, 422, 'due outstanding: settle first');
    assert.equal((await pay(ctx, ctx.accountant, w.id, { payment_type: 'partial', amount: 100, paid_on: day(2) })).status, 400, 'future date');
    assert.equal((await pay(ctx, ctx.accountant, w.id, { payment_type: 'partial', amount: 100, payment_mode: 'Gold' })).status, 400);
    const p1 = await pay(ctx, ctx.accountant, w.id, { payment_type: 'partial', amount: 500, reference: 'R1' }, 'labour-pay-key-1');
    assert.equal(p1.status, 201);
    assert.deepEqual([p1.body.balance.earned, p1.body.balance.paid, p1.body.balance.due, p1.body.balance.advance], [1500, 500, 1000, 0]);
    assert.equal((await pay(ctx, ctx.accountant, w.id, { payment_type: 'partial', amount: 500, reference: 'R1' }, 'labour-pay-key-1')).status, 200, 'retry');
    assert.equal((await ledger(ctx.project.id)).length, 1, 'one ledger entry for one payment');
    const full = await pay(ctx, ctx.admin, w.id, { payment_type: 'full', amount: 5 });
    assert.equal(full.status, 201);
    assert.deepEqual([full.body.balance.paid, full.body.balance.due], [2000 - 500, 0], 'full pays exactly the due, ignoring any supplied amount');
    assert.equal((await pay(ctx, ctx.admin, w.id, { payment_type: 'full' })).status, 422, 'nothing left to settle');
    assert.equal((await pay(ctx, ctx.admin, w.id, { payment_type: 'partial', amount: 1 })).status, 422);
    const rows = await ledger(ctx.project.id);
    assert.deepEqual(rows.map((x) => [x.entry_type, x.category, x.amount]), [['expense', 'labour', '500.00'], ['expense', 'labour', '1000.00']]);
    assert.ok(rows.every((x) => /^VCH-\d{6}$/.test(x.voucher_no)));
    const history = (await api('get', `${ctx.base}/${w.id}/payments`, ctx.accountant)).body;
    assert.equal(history.payments.length, 2);
    assert.equal(history.payments[0].recorded_by_name !== null, true);
    // an advance after settling, then future earnings absorb it exactly once
    const adv = await pay(ctx, ctx.accountant, w.id, { payment_type: 'advance', amount: 2000 });
    assert.deepEqual([adv.body.balance.due, adv.body.balance.advance], [0, 2000]);
    const r = await row(ctx, w.id);
    assert.deepEqual([r.current_due, r.current_advance], [0, 2000]);

    // concurrent partial payments cannot exceed the due
    const w2 = (await addWorker(ctx, { joining_date: day(-1), daily_wage: 1000 })).body.worker;
    await mark(ctx, ctx.engineer, w2.id, day(0), 'present');
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => pay(ctx, ctx.accountant, w2.id, { payment_type: 'partial', amount: 400 })));
    assert.equal(results.filter((x) => x.status === 201).length, 2, 'only two 400s fit into 1000');
    assert.equal((await row(ctx, w2.id)).current_due, 200);
  });

  test('advance workflow: earned 0, advance 2,000, one full day at 1,000 leaves advance 1,000 with no double deduction', async () => {
    const ctx = await setup();
    const w = (await addWorker(ctx, { joining_date: day(-2), daily_wage: 1000 })).body.worker;
    const adv = await pay(ctx, ctx.accountant, w.id, { payment_type: 'advance', amount: 2000 });
    assert.deepEqual([adv.body.balance.earned, adv.body.balance.due, adv.body.balance.advance], [0, 0, 2000]);
    await mark(ctx, ctx.engineer, w.id, day(0), 'present');
    let r = await row(ctx, w.id);
    assert.deepEqual([r.earned_total, r.paid_total, r.current_due, r.current_advance], [1000, 2000, 0, 1000]);
    await mark(ctx, ctx.engineer, w.id, day(0), 'present'); // repeating the same mark changes nothing
    r = await row(ctx, w.id);
    assert.equal(r.current_advance, 1000);
    assert.equal((await ledger(ctx.project.id)).length, 1);
  });

  test('cost report: period figures, opening and closing balance, an earlier advance never disappears', async () => {
    const ctx = await setup();
    const w = (await addWorker(ctx, { joining_date: day(-20), daily_wage: 1000 })).body.worker;
    await mark(ctx, ctx.pm, w.id, day(-15), 'present');
    await pay(ctx, ctx.accountant, w.id, { payment_type: 'full', paid_on: day(-15) });
    await pay(ctx, ctx.accountant, w.id, { payment_type: 'advance', amount: 3000, paid_on: day(-14) });
    await mark(ctx, ctx.pm, w.id, day(-3), 'present');
    await mark(ctx, ctx.pm, w.id, day(-2), 'half');
    const all = await row(ctx, w.id);
    assert.deepEqual([all.earned, all.paid, all.closing_balance, all.due, all.advance], [2500, 4000, -1500, 0, 1500]);
    const recent = await row(ctx, w.id, `?from=${day(-5)}&to=${day(0)}`);
    assert.deepEqual([recent.earned, recent.paid, recent.opening_balance, recent.closing_balance, recent.advance, recent.due], [1500, 0, -3000, -1500, 1500, 0], 'the earlier advance still shows in opening and closing balance');
    assert.deepEqual([recent.full_days, recent.half_days, recent.payable_days], [1, 1, 1.5]);
    assert.equal((await api('get', `${ctx.base}/cost-report?from=${day(0)}&to=${day(-5)}`, ctx.admin)).status, 400);
    assert.equal((await api('get', `${ctx.base}/cost-report?from=bad`, ctx.admin)).status, 400);
    assert.equal((await api('get', `${ctx.base}/cost-report`, ctx.engineer)).status, 403);
    assert.equal((await report(ctx)).totals.paid, 4000);
  });

  test('inactive and ended workers: excluded from new attendance and crew, history kept, never deleted', async () => {
    const ctx = await setup();
    const w = (await addWorker(ctx, { joining_date: day(-5), daily_wage: 1000 })).body.worker;
    await mark(ctx, ctx.pm, w.id, day(-2), 'present');
    assert.equal((await api('patch', `${ctx.base}/${w.id}`, ctx.pm, { worker_status: 'inactive' })).body.worker.status, 'inactive');
    assert.equal((await mark(ctx, ctx.pm, w.id, day(0), 'present')).status, 409, 'inactive workers take no new attendance');
    assert.equal((await api('patch', `${ctx.base}/${w.id}`, ctx.pm, { worker_status: 'active' })).body.worker.status, 'active');
    assert.equal((await api('patch', `${ctx.base}/${w.id}`, ctx.pm, { end_assignment: true, end_date: day(-3) })).status, 400, 'before the last attendance');
    const ended = await api('patch', `${ctx.base}/${w.id}`, ctx.pm, { end_assignment: true, end_date: day(-1) });
    assert.equal(ended.body.worker.status, 'ended');
    assert.equal((await mark(ctx, ctx.pm, w.id, day(0), 'present')).status, 400, 'after the end date');
    assert.equal((await mark(ctx, ctx.pm, w.id, day(-2), 'half')).status, 200, 'a manager can still correct history');
    assert.equal((await pay(ctx, ctx.accountant, w.id, { payment_type: 'full' })).status, 201, 'final dues can still be settled');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM project_labour_assignments WHERE id = $1', [w.id])).rows[0].n, 1);
    assert.equal((await api('patch', `${ctx.base}/${w.id}`, ctx.pm, { name: 'x', version: 999 })).status, 409);
  });

  test('phase crew: only active workers of the project, no duplicates, removal keeps history, attendance and wages unaffected', async () => {
    const ctx = await setup();
    const [w1, w2] = [(await addWorker(ctx)).body.worker, (await addWorker(ctx)).body.worker];
    const foreign = await makeProject(ctx.admin, { budget: 1 });
    const foreignWorker = (await api('post', `/projects/${foreign.project.id}/labour`, ctx.admin, { name: `${TEST_PREFIX} Foreign ${(seq += 1)}`, joining_date: day(-1), daily_wage: 500 })).body.worker;
    const path = (phase) => `/projects/${ctx.project.id}/phases/${phase}/crew`;
    const [p1, p2] = ctx.phases;
    assert.equal((await api('get', path(p1.id), ctx.engineer)).body.available.length, 2);
    assert.equal((await api('post', path(p1.id), ctx.pm, { worker_ids: [w1.worker_id, foreignWorker.worker_id] })).status, 400, 'unrelated worker rejected');
    assert.equal((await api('post', path(p1.id), ctx.engineer, { worker_ids: [] })).status, 400);
    assert.equal((await api('post', path(p1.id), ctx.pm, { worker_ids: [w1.worker_id, w2.worker_id] })).status, 201);
    assert.equal((await api('post', path(p2.id), ctx.pm, { worker_ids: [w1.worker_id] })).status, 201, 'same worker in several phases');
    assert.equal((await api('post', path(p1.id), ctx.pm, { worker_ids: [w1.worker_id] })).status, 409, 'duplicate');
    assert.equal((await api('post', path(p1.id), ctx.accountant, { worker_ids: [w1.worker_id] })).status, 403);
    const phases = (await api('get', `/projects/${ctx.project.id}/phases`, ctx.admin)).body.phases;
    assert.deepEqual(phases.filter((p) => [p1.id, p2.id].includes(p.id)).map((p) => p.crew_count), [2, 1]);
    assert.equal((await api('get', path(p1.id), ctx.engineer)).body.crew.length, 2);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM labour_attendance WHERE project_id = $1', [ctx.project.id])).rows[0].n, 0, 'assigning crew never marks attendance');
    await mark(ctx, ctx.pm, w1.id, day(0), 'present');
    assert.equal((await row(ctx, w1.id)).earned, 1000, 'two phases, one day, one wage');
    assert.equal((await api('delete', `${path(p1.id)}/${w1.worker_id}`, ctx.pm)).status, 200);
    assert.equal((await api('delete', `${path(p1.id)}/${w1.worker_id}`, ctx.pm)).status, 404);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM phase_crew_assignments WHERE assignment_id = $1', [w1.id])).rows[0].n, 2, 'history row kept');
    assert.equal((await api('post', path(p1.id), ctx.pm, { worker_ids: [w1.worker_id] })).status, 201, 'can be re-assigned');
    await api('patch', `${ctx.base}/${w2.id}`, ctx.pm, { worker_status: 'inactive' });
    assert.equal((await api('post', path(p2.id), ctx.pm, { worker_ids: [w2.worker_id] })).status, 400, 'inactive worker');
  });

  test('bulk settlement: one transaction, exact due per worker, retried safely, nothing-due workers skipped', async () => {
    const ctx = await setup();
    const [a, b, c] = [(await addWorker(ctx)).body.worker, (await addWorker(ctx)).body.worker, (await addWorker(ctx)).body.worker];
    await mark(ctx, ctx.pm, a.id, day(0), 'present');
    await mark(ctx, ctx.pm, b.id, day(0), 'half');
    const bulk = (body, key = 'bulk-pay-key-001') => api('post', `${ctx.base}/bulk-payments`, ctx.accountant, { payment_mode: 'Bank Transfer', ...body }, { 'Idempotency-Key': key });
    assert.equal((await bulk({ assignment_ids: [] })).status, 400);
    assert.equal((await api('post', `${ctx.base}/bulk-payments`, ctx.accountant, { payment_mode: 'Cash', assignment_ids: [a.id] })).status, 400, 'idempotency key required');
    assert.equal((await api('post', `${ctx.base}/bulk-payments`, ctx.pm, { payment_mode: 'Cash', assignment_ids: [a.id] }, { 'Idempotency-Key': 'bulk-pay-key-xyz' })).status, 403);
    const res = await bulk({ assignment_ids: [a.id, b.id, c.id] });
    assert.equal(res.status, 201);
    assert.equal(res.body.total, 1500);
    assert.deepEqual(res.body.skipped, [c.id]);
    assert.equal((await bulk({ assignment_ids: [a.id, b.id, c.id] })).status, 200, 'retry is idempotent');
    const rows = await ledger(ctx.project.id);
    assert.deepEqual(rows.map((x) => x.amount), ['1000.00', '500.00'], 'one entry per worker, exactly once');
    assert.equal(new Set(rows.map((x) => x.voucher_no)).size, 2);
    assert.equal((await row(ctx, a.id)).current_due, 0);
  });
});
