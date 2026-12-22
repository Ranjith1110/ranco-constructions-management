// Additive schema for Company Settings. The authoritative company profile stays the single company_settings row that
// invoices, quotations and purchase orders already read; this only adds the missing identity, logo and location columns.
// Nothing is seeded: every new column starts empty, so no company detail or coordinate is ever invented.
export const companySchemaSQL = `
    ALTER TABLE company_settings
        ADD COLUMN IF NOT EXISTS company_name VARCHAR(200),
        ADD COLUMN IF NOT EXISTS country VARCHAR(100),
        ADD COLUMN IF NOT EXISTS phone_country_code VARCHAR(5),
        ADD COLUMN IF NOT EXISTS logo_key VARCHAR(160),
        ADD COLUMN IF NOT EXISTS logo_mime VARCHAR(40),
        ADD COLUMN IF NOT EXISTS logo_updated_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1,
        ADD COLUMN IF NOT EXISTS office_name VARCHAR(150),
        ADD COLUMN IF NOT EXISTS office_latitude NUMERIC(9, 6),
        ADD COLUMN IF NOT EXISTS office_longitude NUMERIC(9, 6),
        ADD COLUMN IF NOT EXISTS office_radius_m INT,
        ADD COLUMN IF NOT EXISTS office_restriction_enabled BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS office_updated_by INT REFERENCES users(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS office_updated_at TIMESTAMPTZ;

    DO $$
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_office_coordinates_check') THEN
            ALTER TABLE company_settings ADD CONSTRAINT company_office_coordinates_check CHECK (
                (office_latitude IS NULL OR office_latitude BETWEEN -90 AND 90)
                AND (office_longitude IS NULL OR office_longitude BETWEEN -180 AND 180)
                AND ((office_latitude IS NULL) = (office_longitude IS NULL))
                AND (office_radius_m IS NULL OR office_radius_m BETWEEN 10 AND 5000)
                AND (NOT office_restriction_enabled OR (office_latitude IS NOT NULL AND office_radius_m IS NOT NULL))
            ) NOT VALID;
        END IF;
    END $$;

    -- One geofence per project (the primary key makes a duplicate impossible). It is deliberately separate from
    -- projects.latitude/longitude, which stay the project's own map pin and are never overwritten from here.
    CREATE TABLE IF NOT EXISTS project_site_locations (
        project_id INT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        latitude NUMERIC(9, 6) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
        longitude NUMERIC(9, 6) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
        radius_m INT NOT NULL CHECK (radius_m BETWEEN 10 AND 5000),
        restriction_enabled BOOLEAN NOT NULL DEFAULT true,
        notes VARCHAR(500),
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        updated_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
`;
