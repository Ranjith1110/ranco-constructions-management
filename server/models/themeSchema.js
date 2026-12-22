// The one global colour palette. A single row holds only the overridden tokens per theme; anything absent falls back to
// the stylesheet's approved default. `version` rises on every change and guards against two editors overwriting each other.
export const themeSchemaSQL = `
    CREATE TABLE IF NOT EXISTS theme_settings (
        id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        light JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(light) = 'object'),
        dark JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(dark) = 'object'),
        version INT NOT NULL DEFAULT 0,
        updated_by INT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    INSERT INTO theme_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
`;
