// One line per request: method, path WITHOUT query string (may carry tokens), status, duration.
// Bodies, headers and cookies are never logged.
export const requestLogger = (req, res, next) => {
    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
        const path = req.originalUrl.split('?')[0];
        if (path.startsWith('/api/health') && res.statusCode < 400) return;
        const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
        console.log(`${req.method} ${path} ${res.statusCode} ${ms.toFixed(1)}ms`);
    });
    next();
};
