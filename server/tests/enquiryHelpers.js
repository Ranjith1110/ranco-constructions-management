import request from 'supertest';
import app from '../app.js';
import { setTransport } from '../config/email.js';
import { drainNotifications } from '../services/enquiryService.js';
import { TEST_PREFIX } from './helpers.js';

let counter = 0;
export const enquiryBody = (extra = {}) => ({
  fullName: `${TEST_PREFIX} enquirer ${(counter += 1)}`, phone: '+919876543210', email: `enq${process.pid}-${counter}@example.test`,
  companyName: 'Acme Homes', location: 'Chennai', projectType: 'Residential', estimatedBudget: 2500000, requirements: 'Two floor house.\nSecond line.', ...extra,
});
export const submit = (body = enquiryBody(), headers = {}) => request(app).post('/api/public/enquiries').set(headers).send(body);

/** Installs a fake mail transport that records messages; `fail` makes every send reject with an SMTP-like error. */
export function fakeTransport({ fail = false } = {}) {
  const sent = [];
  const transport = {
    sent, attempts: 0,
    async sendMail(message) {
      transport.attempts += 1;
      if (fail) throw Object.assign(new Error('535 auth failed for user sender@example.test with secret'), { code: 'EAUTH' });
      sent.push(message);
      return { accepted: [message.to], messageId: `<${transport.attempts}@test>` };
    },
  };
  setTransport(transport);
  return transport;
}
export const settle = () => drainNotifications();
