import app from './app.js';
import { env } from './config/env.js';
import { connectDB, closePool } from './config/db.js';
import { initSchema } from './models/initSchema.js';
import { resumeNotifications } from './services/enquiryService.js';
import { sweepReminders } from './services/notificationService.js';

let server;
let shuttingDown = false;

const shutdown = async (reason, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Shutting down (${reason})...`);

    // Never hang forever on a stuck connection.
    const forceTimer = setTimeout(() => {
        console.error(`Graceful shutdown timed out after ${env.shutdownTimeoutMs} ms; forcing exit`);
        server?.closeAllConnections();
        process.exit(1);
    }, env.shutdownTimeoutMs);
    forceTimer.unref();

    let code = exitCode;
    try {
        if (server) {
            // Stop accepting new connections; in-flight requests may finish until the timer above fires.
            await new Promise((resolve) => {
                server.close(resolve);
                server.closeIdleConnections();
            });
        }
        await closePool();
        console.log('Shutdown complete');
    } catch (error) {
        console.error('Error during shutdown:', error.message);
        code = 1;
    }
    process.exit(code);
};

const startServer = async () => {
    try {
        await connectDB();
        await initSchema();
        await new Promise((resolve, reject) => {
            server = app.listen(env.port, env.host);
            server.once('error', reject);
            server.once('listening', resolve);
        });
        // Matches typical reverse-proxy keep-alive to avoid sporadic 502s.
        server.keepAliveTimeout = 65000;
        server.headersTimeout = 66000;
        console.log(`Server running on http://localhost:${server.address().port}`);
        const sweep = () => sweepReminders().catch((error) => console.error('[notifications] reminder check failed', error.code ?? error.message));
        setTimeout(sweep, 5000).unref();
        setInterval(sweep, 15 * 60 * 1000).unref();
        resumeNotifications().catch(() => console.error('[enquiry-email] could not resume pending notifications'));
    } catch (error) {
        console.error('Failed to start server:', error.message);
        await shutdown('startup failure', 1);
    }
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
    console.error('Unhandled promise rejection:', reason);
    shutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (error) => {
    console.error('Uncaught exception:', error);
    shutdown('uncaughtException', 1);
});

startServer();
