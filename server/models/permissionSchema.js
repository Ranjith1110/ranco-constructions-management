// Restrictions an administrator places on a role or on one person. A row only ever takes something away from what the server
// already allows that role; there is no "grant" row, so these tables can never widen anyone's access.
export const permissionSchemaSQL = `
    CREATE TABLE IF NOT EXISTS permission_restrictions (
        id BIGSERIAL PRIMARY KEY,
        role VARCHAR(40),
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        permission_key VARCHAR(60) NOT NULL,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CHECK ((role IS NULL) <> (user_id IS NULL))
    );
    -- The Super Admin may restrict administrators, so the earlier "never admin" rule is removed. Rows are unaffected.
    DO $$
    DECLARE item record;
    BEGIN
        FOR item IN SELECT conname FROM pg_constraint WHERE conrelid = 'permission_restrictions'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%admin%' LOOP
            EXECUTE format('ALTER TABLE permission_restrictions DROP CONSTRAINT %I', item.conname);
        END LOOP;
    END $$;
    CREATE UNIQUE INDEX IF NOT EXISTS permission_restrictions_user_key ON permission_restrictions (user_id, permission_key) WHERE user_id IS NOT NULL;
`;

// Role restrictions per company. Rows with no company_id are the approved default that every company inherits; they are no
// longer changed by any API. The first save for a company copies them and records the company here, after which only its
// own rows apply to it (an empty set included). Additive: no existing row is changed or removed.
export const companyPermissionSchemaSQL = `
    CREATE TABLE IF NOT EXISTS company_permission_configs (
        company_id INT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
        updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    ALTER TABLE permission_restrictions ADD COLUMN IF NOT EXISTS company_id INT REFERENCES companies(id) ON DELETE CASCADE;
    DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'permission_restrictions'::regclass AND conname = 'permission_restrictions_company_role_only') THEN
            ALTER TABLE permission_restrictions ADD CONSTRAINT permission_restrictions_company_role_only CHECK (company_id IS NULL OR role IS NOT NULL);
        END IF;
    END $$;
    DROP INDEX IF EXISTS permission_restrictions_role_key;
    CREATE UNIQUE INDEX IF NOT EXISTS permission_restrictions_default_key ON permission_restrictions (role, permission_key) WHERE role IS NOT NULL AND company_id IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS permission_restrictions_company_key ON permission_restrictions (company_id, role, permission_key) WHERE company_id IS NOT NULL;
`;
