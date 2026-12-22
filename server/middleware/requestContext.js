import crypto from 'node:crypto';
import { runWithRequest } from '../utils/requestContext.js';

// Gives every API request an id (shown in audit events) and makes it available to the audit service. A caller-supplied
// X-Request-Id is accepted only when it is a short, plain token; otherwise a fresh id is generated.
export function requestContext(req, res, next) {
    const supplied = req.get('X-Request-Id');
    const requestId = supplied && /^[A-Za-z0-9_-]{8,64}$/.test(supplied) ? supplied : crypto.randomUUID();
    req.requestId = requestId;
    res.set('X-Request-Id', requestId);
    runWithRequest({ requestId, correlationId: requestId, ip: (req.ip ?? '').slice(0, 64) || null }, next);
}
