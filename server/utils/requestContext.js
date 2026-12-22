import { AsyncLocalStorage } from 'node:async_hooks';

// Per-request values (request id, client address) that the audit service reads without every service having to pass them on.
const storage = new AsyncLocalStorage();
export const runWithRequest = (context, work) => storage.run(context, work);
export const currentRequest = () => storage.getStore() ?? {};
