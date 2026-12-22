// Imported FIRST by every test file: pins an isolated test environment before the app reads configuration.
// Database settings come from .env.test (never .env); DB_NAME must end with "_test" (enforced in config/env.js).
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-jwt-secret-that-is-at-least-32-chars';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.JWT_EXPIRES_IN = '1h';
process.env.AUTH_RATE_LIMIT_MAX ??= '100000';
process.env.DB_CONNECTION_TIMEOUT_MS ??= '1500';

// Uploaded files of the tests go to a throwaway folder, never to the real upload directory.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.UPLOAD_DIR ??= fs.mkdtempSync(path.join(os.tmpdir(), 'cms-uploads-'));

// Email: tests never reach a real mail server. The sender, recipient and URL below are fake; the host points at a closed
// local port so an un-mocked send fails fast instead of reaching the network.
process.env.EMAIL_ENABLED ??= 'true';
process.env.EMAIL_HOST ??= '127.0.0.1';
process.env.EMAIL_PORT ??= '1';
process.env.EMAIL_USER ??= 'sender@example.test';
process.env.EMAIL_PASS ??= 'not-a-real-password';
process.env.EMAIL_TO ??= 'inbox@example.test';
process.env.EMAIL_FROM_NAME ??= 'Vasantha Test';
process.env.EMAIL_RETRY_DELAY_MS ??= '0';
process.env.EMAIL_MAX_ATTEMPTS ??= '2';
process.env.PUBLIC_FRONTEND_URL ??= 'http://localhost:5173';
process.env.ENQUIRY_RATE_LIMIT_MAX ??= '100000';
