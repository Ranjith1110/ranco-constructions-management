// Companies and their dashboard branding. Exactly one company holds `data_access`: the one that owns the existing business
// data and company profile. Business data is NOT partitioned by company, so every other company is branding-and-users only.
export const companyBrandingSchemaSQL = `
    CREATE TABLE IF NOT EXISTS companies (
        id SERIAL PRIMARY KEY,
        name VARCHAR(200) NOT NULL,
        code VARCHAR(60) NOT NULL UNIQUE,
        status VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        data_access BOOLEAN NOT NULL DEFAULT false,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS companies_name_lower_uidx ON companies (lower(name));
    CREATE UNIQUE INDEX IF NOT EXISTS companies_one_data_access_uidx ON companies (data_access) WHERE data_access;

    CREATE TABLE IF NOT EXISTS company_branding (
        company_id INT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
        light JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(light) = 'object'),
        dark JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(dark) = 'object'),
        logo_key VARCHAR(160),
        logo_mime VARCHAR(40),
        version INT NOT NULL DEFAULT 0,
        updated_by INT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );

    -- The existing company, once. Its name comes from the company profile when one has been entered.
    INSERT INTO companies (name, code, data_access)
    SELECT COALESCE((SELECT NULLIF(btrim(company_name), '') FROM company_settings WHERE id = 1), 'Ranco Construction Management'), 'primary', true
     WHERE NOT EXISTS (SELECT 1 FROM companies WHERE data_access);

    -- One-time migration, keyed on the column not existing yet: every existing account joins that company and the palette
    -- that was applied to everyone becomes that company's palette. The old theme_settings row is kept, no longer used.
    DO $$
    DECLARE primary_id INT;
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'company_id') THEN
            ALTER TABLE users ADD COLUMN company_id INT REFERENCES companies(id) ON DELETE RESTRICT;
            SELECT id INTO primary_id FROM companies WHERE data_access;
            UPDATE users SET company_id = primary_id WHERE role <> 'super_admin';
            INSERT INTO company_branding (company_id, light, dark, version, updated_by, updated_at)
            SELECT primary_id, light, dark, version, updated_by, updated_at FROM theme_settings
             WHERE id = 1 AND (light <> '{}'::jsonb OR dark <> '{}'::jsonb)
            ON CONFLICT (company_id) DO NOTHING;
        END IF;
    END $$;
    CREATE INDEX IF NOT EXISTS users_company_idx ON users (company_id);
`;
