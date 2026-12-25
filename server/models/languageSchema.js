// Language settings. Additive only: nullable columns and one single-row table. A company with NULL columns follows the
// platform; a user with a NULL preference follows their company.
export const languageSchemaSQL = `
    ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_locale VARCHAR(10);
    ALTER TABLE companies ADD COLUMN IF NOT EXISTS enabled_locales TEXT[];
    ALTER TABLE companies ADD COLUMN IF NOT EXISTS default_locale VARCHAR(10);
    ALTER TABLE companies ADD COLUMN IF NOT EXISTS language_version INT NOT NULL DEFAULT 0;

    CREATE TABLE IF NOT EXISTS platform_language_settings (
        id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        enabled_locales TEXT[] NOT NULL DEFAULT ARRAY['en-IN'],
        default_locale VARCHAR(10) NOT NULL DEFAULT 'en-IN',
        version INT NOT NULL DEFAULT 0,
        updated_by INT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    INSERT INTO platform_language_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
`;
