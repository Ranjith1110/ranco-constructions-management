import { env } from '../config/env.js';
import { cookieOptions } from '../middleware/authMiddleware.js';
import * as authService from '../services/authService.js';

const handler = (work) => (req, res, next) => work(req, res).catch(next);
const contextOf = (req) => ({ ip: req.ip, userAgent: req.headers['user-agent'] });

export const login = handler(async (req, res) => {
    const result = await authService.login(req.body, contextOf(req));
    res.cookie(env.session.cookieName, result.token, cookieOptions());
    // `token` is for API clients (scripts, tests). The web app ignores it and relies on the HttpOnly cookie.
    res.json(result);
});

export const getMe = handler(async (req, res) => res.json(await authService.currentProfile(req.user, req.session)));

export const logout = handler(async (req, res) => {
    await authService.logout(req.user, req.session, contextOf(req));
    res.clearCookie(env.session.cookieName, { ...cookieOptions(), maxAge: undefined });
    res.json({ message: 'Signed out' });
});

export const changePassword = handler(async (req, res) => {
    await authService.changePassword(req.user, req.session, req.body, contextOf(req));
    res.json({ message: 'Password changed' });
});
