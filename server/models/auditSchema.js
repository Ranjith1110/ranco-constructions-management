// Centralised, append-only business activity history. Additive and idempotent (CREATE ... IF NOT EXISTS).
//
// Design notes
//  * actor_user_id / project_id / entity_id are plain values, NOT foreign keys: history must stay readable and must never be
//    rewritten when a user is deleted or a record is archived (a FK with ON DELETE SET NULL would UPDATE the audit row).
//  * actor_role and actor_name are snapshots taken when the event happened.
//  * Triggers reject UPDATE, DELETE and TRUNCATE on both tables. This stops the application and ordinary database roles; it does
//    NOT stop a database owner or superuser, who can drop the triggers. No stronger claim is made.
export const auditSchemaSQL = `
    CREATE TABLE IF NOT EXISTS audit_events (
        id BIGSERIAL PRIMARY KEY,
        actor_user_id INT,
        actor_role VARCHAR(30),
        actor_name VARCHAR(150),
        module_key VARCHAR(40) NOT NULL,
        action_type VARCHAR(40) NOT NULL,
        entity_type VARCHAR(40) NOT NULL,
        entity_id VARCHAR(64),
        entity_label VARCHAR(200),
        project_id INT,
        summary VARCHAR(400) NOT NULL,
        source VARCHAR(12) NOT NULL DEFAULT 'user' CHECK (source IN ('user', 'system', 'public')),
        request_id VARCHAR(80),
        correlation_id VARCHAR(80),
        dedupe_key VARCHAR(160),
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        ip VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS audit_events_created_idx ON audit_events (created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS audit_events_entity_idx ON audit_events (entity_type, entity_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS audit_events_project_idx ON audit_events (project_id, created_at DESC, id DESC) WHERE project_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS audit_events_actor_idx ON audit_events (actor_user_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS audit_events_module_idx ON audit_events (module_key, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS audit_events_action_idx ON audit_events (action_type, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS audit_events_dedupe_uidx ON audit_events (dedupe_key) WHERE dedupe_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS audit_changes (
        id BIGSERIAL PRIMARY KEY,
        audit_event_id BIGINT NOT NULL REFERENCES audit_events(id) ON DELETE RESTRICT,
        field_name VARCHAR(80) NOT NULL,
        field_label VARCHAR(120) NOT NULL,
        previous_value TEXT,
        updated_value TEXT
    );
    CREATE INDEX IF NOT EXISTS audit_changes_event_idx ON audit_changes (audit_event_id, id);

    CREATE OR REPLACE FUNCTION audit_block_change() RETURNS trigger AS $fn$
    BEGIN
        RAISE EXCEPTION 'The audit trail is append-only (% on % is not allowed)', TG_OP, TG_TABLE_NAME USING ERRCODE = '42501';
    END;
    $fn$ LANGUAGE plpgsql;

    DO $$
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_events_append_only') THEN
            CREATE TRIGGER audit_events_append_only BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION audit_block_change();
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_changes_append_only') THEN
            CREATE TRIGGER audit_changes_append_only BEFORE UPDATE OR DELETE ON audit_changes FOR EACH ROW EXECUTE FUNCTION audit_block_change();
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_events_no_truncate') THEN
            CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events FOR EACH STATEMENT EXECUTE FUNCTION audit_block_change();
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_changes_no_truncate') THEN
            CREATE TRIGGER audit_changes_no_truncate BEFORE TRUNCATE ON audit_changes FOR EACH STATEMENT EXECUTE FUNCTION audit_block_change();
        END IF;
    END $$;
`;
