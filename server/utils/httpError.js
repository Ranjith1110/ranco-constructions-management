// Error with an HTTP status whose message is safe to show to the client (see middleware/errorMiddleware.js).
export class HttpError extends Error {
    constructor(status, message, errorCode) {
        super(message);
        this.name = 'HttpError';
        this.status = status;
        this.expose = true;
        if (errorCode) this.errorCode = errorCode;
    }
}
