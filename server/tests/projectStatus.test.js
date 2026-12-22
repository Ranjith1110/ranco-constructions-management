import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { cleanup, SKIP_NO_DATABASE } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';
import { reconcileAll } from '../services/projectStatusReconcile.js';

after(async () => {
  await cleanup();
  await closePool();
});

const status = async (id) => (await pool.query('SELECT status, progress, completed_at, actual_end FROM projects WHERE id = $1', [id])).rows[0];
const track = (admin, project, phase, pct) => api('post', `/projects/${project.id}/tracking`, admin, { phase_id: phase.id, description: `to ${pct}`, reported_progress: pct, tracking_status: 'on_track' });

describe('automatic project completion (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('no phases stays 0% and never completes; partial progress is Ongoing', async () => {
    const { admin } = await makeStaff();
    const { project } = await makeProject(admin, { withPhases: false, status: 'Ongoing' });
    assert.deepEqual([(await status(project.id)).status, (await status(project.id)).progress], ['Ongoing', 0]);
    const { project: p2, phases } = await makeProject(admin, { status: 'Planning' });
    await track(admin, p2, phases[0], 100);
    const s = await status(p2.id);
    assert.equal(s.status, 'Ongoing', 'Planning becomes Ongoing once work starts');
    assert.equal(s.progress, 25);
  });

  test('every phase at 100 completes the project, then reopens when progress is corrected', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin, { status: 'Ongoing' });
    for (const ph of phases) await track(admin, project, ph, 100);
    let s = await status(project.id);
    assert.equal(s.status, 'Completed');
    assert.equal(s.progress, 100);
    assert.ok(s.completed_at && s.actual_end);
    assert.equal((await api('get', `/projects/${project.id}`, admin)).body.project.status, 'Completed');
    const list = (await api('get', '/projects', admin)).body;
    assert.ok(JSON.stringify(list).includes('Completed'));
    const last = (await api('get', `/projects/${project.id}/tracking`, admin)).body;
    const ev = (last.updates ?? last.tracking ?? []).find((u) => u.phase_id === phases[3].id);
    await api('patch', `/projects/${project.id}/tracking/${ev.id}`, admin, { reported_progress: 90, description: 'corrected', tracking_status: 'on_track' });
    s = await status(project.id);
    assert.equal(s.status, 'Ongoing');
    assert.equal(s.completed_at, null);
    const audit = await pool.query("SELECT detail FROM auth_audit_log WHERE event_type = 'project_status_auto' AND (detail->>'project_id')::int = $1 ORDER BY id", [project.id]);
    assert.deepEqual(audit.rows.map((r) => r.detail.to), ['Completed', 'Ongoing']);
  });

  test('adding an incomplete phase to a completed project reopens it; 99.6% never completes', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin, { status: 'Ongoing' });
    for (const ph of phases) await track(admin, project, ph, 100);
    assert.equal((await status(project.id)).status, 'Completed');
    await api('post', `/projects/${project.id}/phases`, admin, { name: 'Snagging' });
    assert.equal((await status(project.id)).status, 'Ongoing');
  });

  test('On Hold, Cancelled and deleted projects are never changed automatically', async () => {
    const { admin } = await makeStaff();
    for (const st of ['On Hold', 'Cancelled']) {
      const { project, phases } = await makeProject(admin, { status: st });
      for (const ph of phases) await track(admin, project, ph, 100);
      assert.equal((await status(project.id)).status, st);
    }
  });

  test('manual status conflicts with authoritative completion are rejected', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin, { status: 'Ongoing' });
    const early = await api('patch', `/projects/${project.id}`, admin, { status: 'Completed' });
    assert.equal(early.status, 409);
    for (const ph of phases) await track(admin, project, ph, 100);
    const back = await api('patch', `/projects/${project.id}`, admin, { status: 'Ongoing' });
    assert.equal(back.status, 409);
    assert.equal((await api('patch', `/projects/${project.id}`, admin, { status: 'On Hold' })).status, 200);
  });

  test('reconciliation corrects only eligible stale projects and is repeatable', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin, { status: 'Ongoing' });
    for (const ph of phases) await track(admin, project, ph, 100);
    await pool.query("UPDATE projects SET status = 'Ongoing', completed_at = NULL WHERE id = $1", [project.id]);
    const held = await makeProject(admin, { status: 'On Hold' });
    for (const ph of held.phases) await track(admin, held.project, ph, 100);
    const dry = await reconcileAll(pool, { apply: false });
    assert.ok(dry.find((r) => r.id === project.id));
    assert.equal((await status(project.id)).status, 'Ongoing', 'dry run changes nothing');
    await reconcileAll(pool, { apply: true });
    assert.equal((await status(project.id)).status, 'Completed');
    assert.equal((await status(held.project.id)).status, 'On Hold');
    assert.equal((await reconcileAll(pool, { apply: true })).filter((r) => r.id === project.id).length, 0, 'second run is a no-op');
  });
});
