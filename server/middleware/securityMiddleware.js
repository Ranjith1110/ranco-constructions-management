import { env } from '../config/env.js';

// Browsers always send an Origin header on cross-site state-changing requests. If it is present and is not our own
// frontend, the request is refused before any handler (login included) runs. Non-browser clients send none.
export const originGuard = (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (origin && origin !== env.frontendOrigin) {
        return res.status(403).json({ message: 'Request origin is not allowed', code: 'ORIGIN_NOT_ALLOWED' });
    }
    return next();
};

// API responses carry private data and must never be stored by the browser or a proxy (also protects Back after logout).
export const noStore = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
};
