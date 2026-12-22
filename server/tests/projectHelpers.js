import request from 'supertest';
import app from '../app.js';
import { bearer, createClient, createUser, TEST_PREFIX } from './helpers.js';

export const api = (method, path, user, body, headers = {}) => {
  const req = request(app)[method](`/api${path}`).set(bearer(user)).set(headers);
  return body === undefined ? req : req.send(body);
};

let counter = 0;
export const projectName = (label = 'p') => `${TEST_PREFIX} ${label} ${(counter += 1)}`;

/** Phase names the test helper adds (the application itself creates none). */
export const TEST_PHASES = ['Foundation', 'Engineering', 'Procurement', 'Construction'];

/** Creates a project. New projects have no phases, so the helper adds four named ones through the API unless `withPhases: false`. */
export async function makeProject(admin, { withPhases = true, ...extra } = {}) {
  const client = extra.client_id ? null : await createClient();
  const res = await api('post', '/projects', admin, { name: projectName(), client_id: client?.id, ...extra });
  if (res.status !== 201) throw new Error(`project creation failed: ${res.status} ${JSON.stringify(res.body)}`);
  if (withPhases) {
    for (const name of TEST_PHASES) {
      const added = await api('post', `/projects/${res.body.project.id}/phases`, admin, { name });
      if (added.status !== 201) throw new Error(`phase creation failed: ${added.status} ${JSON.stringify(added.body)}`);
    }
  }
  const phases = (await api('get', `/projects/${res.body.project.id}/phases`, admin)).body.phases;
  return { project: res.body.project, phases, client };
}

export async function makeStaff() {
  return {
    admin: await createUser({ role: 'admin' }),
    pm: await createUser({ role: 'project_manager' }),
    engineer: await createUser({ role: 'site_engineer' }),
    otherEngineer: await createUser({ role: 'site_engineer' }),
    accountant: await createUser({ role: 'accountant' }),
    buyer: await createUser({ role: 'procurement_officer' }),
    client: await createUser({ role: 'client' }),
    vendor: await createUser({ role: 'vendor' }),
  };
}

export const post = (user, path, fields, files = []) => {
  let req = request(app).post(`/api${path}`).set(bearer(user));
  for (const [key, value] of Object.entries(fields)) req = req.field(key, String(value));
  for (const file of files) req = req.attach(file.field, file.buffer, file.name);
  return req;
};
