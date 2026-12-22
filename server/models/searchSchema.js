// Each person's recent searches. Only what they deliberately submitted or opened is kept, at most 20 rows per person.
export const searchSchemaSQL = `
    CREATE TABLE IF NOT EXISTS search_history (
        id BIGSERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind VARCHAR(10) NOT NULL CHECK (kind IN ('query', 'record')),
        item_key VARCHAR(120) NOT NULL,
        entity_type VARCHAR(30),
        entity_id INTEGER,
        query_text VARCHAR(80),
        used_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        UNIQUE (user_id, kind, item_key)
    );
    CREATE INDEX IF NOT EXISTS search_history_recent_idx ON search_history (user_id, used_at DESC);
`;
