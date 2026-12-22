export const notFound = (req, res, next) => {
    const error = new Error(`Route not found - ${req.originalUrl.split('?')[0]}`);
    error.status = 404;
    next(error);
};

// SQLSTATE -> safe client message. Raw database messages never reach the client.
const POSTGRES_ERRORS = {
    23505: [409, 'A record with the same unique value already exists'],
    23503: [409, 'The operation conflicts with a related record'],
    23514: [400, 'A value violates a data rule'],
    23502: [400, 'A required value is missing'],
    22001: [400, 'A value is too long'],
    '22P02': [400, 'A value has an invalid format'],
    22003: [400, 'A numeric value is out of range'],
    22007: [400, 'A date value has an invalid format'],
    22008: [400, 'A date value is out of range'],
    57014: [503, 'The database took too long to respond'],
    '57P01': [503, 'The database is restarting'],
    53300: [503, 'The database is busy'],
};

const CONNECTION_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH']);
const CONNECTION_MESSAGES = /connection terminated|timeout exceeded when trying to connect|the database system is (starting|shutting)/i;

const resolveError = (err) => {
    const status = err.status ?? err.statusCode;
    // Errors that carry their own 4xx status (body-parser: malformed JSON, payload too large, ...).
    if (Number.isInteger(status) && status >= 400 && status < 500) {
        if (err.type === 'entity.parse.failed') return [400, 'Request body contains malformed JSON'];
        if (err.type === 'entity.too.large') return [413, 'Request payload is too large'];
        return [status, err.expose || err.status === 404 ? err.message : 'Bad request'];
    }
    if (POSTGRES_ERRORS[err.code]) return POSTGRES_ERRORS[err.code];
    if (CONNECTION_CODES.has(err.code) || (typeof err.code === 'string' && err.code.startsWith('08')) || CONNECTION_MESSAGES.test(err.message ?? '')) {
        return [503, 'The database is currently unavailable'];
    }
    return [500, 'Internal Server Error'];
};

export const errorHandler = (err, req, res, next) => {
    if (res.headersSent) return next(err);

    const [statusCode, message] = resolveError(err);
    if (statusCode >= 500) {
        // Full detail stays in the server log only.
        console.error(`[error] ${req.method} ${req.originalUrl.split('?')[0]} -> ${statusCode}`, err.stack ?? err);
    }
    const body = { message };
    // Business-rule errors (HttpError) may carry a machine-readable code the frontend can act on.
    if (err.expose === true && typeof err.errorCode === 'string' && statusCode < 500) body.code = err.errorCode;
    return res.status(statusCode).json(body);
};
