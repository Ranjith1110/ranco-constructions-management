// In-app notifications. A notification is a message for one authorised recipient; it is NOT an audit record (the audit trail
// stays the immutable history). Rows are created from committed application events inside the same transaction, so a rolled-back
// action leaves none. (recipient_user_id, dedupe_key) is unique, so a repeated event or refresh can never duplicate a message.
// Additive and idempotent. No sample rows are ever inserted.
export const notificationSchemaSQL = `
    CREATE TABLE IF NOT EXISTS notifications (
        id BIGSERIAL PRIMARY KEY,
        recipient_user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        event_type VARCHAR(40) NOT NULL,
        entity_type VARCHAR(40),
        entity_id VARCHAR(64),
        project_id INT REFERENCES projects(id) ON DELETE CASCADE,
        title VARCHAR(200) NOT NULL,
        message VARCHAR(400) NOT NULL,
        source_event_id BIGINT,
        dedupe_key VARCHAR(160) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        read_at TIMESTAMPTZ,
        CONSTRAINT notifications_dedupe_uq UNIQUE (recipient_user_id, dedupe_key)
    );
    ALTER TABLE notifications
        ADD COLUMN IF NOT EXISTS module VARCHAR(30),
        ADD COLUMN IF NOT EXISTS permission VARCHAR(60),
        ADD COLUMN IF NOT EXISTS link VARCHAR(160),
        ADD COLUMN IF NOT EXISTS actor_user_id INT REFERENCES users(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS priority VARCHAR(10) NOT NULL DEFAULT 'normal',
        ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS notifications_recipient_idx ON notifications (recipient_user_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS notifications_unread_idx ON notifications (recipient_user_id) WHERE read_at IS NULL;
`;
