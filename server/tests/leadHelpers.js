import request from 'supertest';
import app from '../app.js';
import { bearer, TEST_PREFIX } from './helpers.js';

export const api = (method, path, user, body, headers = {}) => {
  const req = request(app)[method](`/api${path}`).set(bearer(user)).set(headers);
  return body === undefined ? req : req.send(body);
};

let counter = 0;
export const leadName = (label = 'lead') => `${TEST_PREFIX} ${label} ${(counter += 1)}`;

/** Creates a lead through the API and returns its body.lead. */
export async function makeLead(user, extra = {}) {
  const res = await api('post', '/leads', user, { name: leadName(), phone: '9876543210', ...extra });
  if (res.status !== 201) throw new Error(`lead creation failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.lead;
}

export const timeline = async (user, id, limit = 100) => (await api('get', `/leads/${id}/activities?limit=${limit}`, user)).body.activities;

/** Calendar date (YYYY-MM-DD) in Asia/Kolkata, shifted by whole days. */
export function istDate(offsetDays = 0, from = new Date()) {
  const shifted = new Date(from.getTime() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(shifted);
}
export const istInstant = (date, time) => `${date}T${time}+05:30`;
