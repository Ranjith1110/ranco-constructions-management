// Additive schema for staff (registered user) attendance, leave and site-visit exceptions. This is deliberately separate from
// construction-labour attendance: nothing here reads or writes labour tables. Nothing is seeded.
export const attendanceSchemaSQL = `
    CREATE TABLE IF NOT EXISTS site_visit_requests (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        visit_date DATE NOT NULL,
        purpose VARCHAR(200) NOT NULL,
        project_id INT REFERENCES projects(id) ON DELETE SET NULL,
        location_text VARCHAR(300) NOT NULL,
        latitude NUMERIC(9, 6) CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
        longitude NUMERIC(9, 6) CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
        reason VARCHAR(500) NOT NULL,
        notes VARCHAR(500),
        status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
        reviewed_by INT REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at TIMESTAMPTZ,
        review_notes VARCHAR(300),
        cancelled_at TIMESTAMPTZ,
        client_request_id VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT site_visit_coords_check CHECK ((latitude IS NULL) = (longitude IS NULL)),
        CONSTRAINT site_visit_reviewed_check CHECK (status NOT IN ('approved', 'rejected') OR reviewed_at IS NOT NULL)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS site_visit_request_uidx ON site_visit_requests (user_id, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS site_visit_user_idx ON site_visit_requests (user_id, visit_date);
    CREATE INDEX IF NOT EXISTS site_visit_status_idx ON site_visit_requests (status, created_at);

    CREATE UNIQUE INDEX IF NOT EXISTS site_visit_active_uidx ON site_visit_requests (user_id, visit_date) WHERE status IN ('pending', 'approved');

    -- One row per staff member per business day (proposed policy: one session a day). The original check-in/out is never rewritten:
    -- corrections live in staff_attendance_corrections.
    CREATE TABLE IF NOT EXISTS staff_attendance_sessions (
        id BIGSERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        work_date DATE NOT NULL,
        check_in_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        check_out_at TIMESTAMPTZ,
        check_in_latitude NUMERIC(9, 6),
        check_in_longitude NUMERIC(9, 6),
        check_in_accuracy_m NUMERIC(8, 1),
        location_type VARCHAR(30) NOT NULL CHECK (location_type IN ('not_required', 'office', 'project_site', 'site_visit_exception')),
        project_id INT REFERENCES projects(id) ON DELETE SET NULL,
        exception_id INT REFERENCES site_visit_requests(id) ON DELETE SET NULL,
        distance_m NUMERIC(10, 1),
        verification VARCHAR(20) NOT NULL CHECK (verification IN ('verified', 'not_required', 'exception')),
        policy JSONB NOT NULL DEFAULT '{}'::jsonb,
        client_request_id VARCHAR(64),
        check_out_request_id VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT staff_sessions_order_check CHECK (check_out_at IS NULL OR check_out_at >= check_in_at),
        CONSTRAINT staff_sessions_day_uq UNIQUE (user_id, work_date)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS staff_sessions_request_uidx ON staff_attendance_sessions (user_id, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS staff_sessions_date_idx ON staff_attendance_sessions (work_date);

    -- Where the person was when they pressed Check In / Check Out (one reading per press, never tracked in between). Legacy rows keep
    -- NULLs and are shown as "Location not recorded". Check-in coordinates live in the original check_in_* columns.
    ALTER TABLE staff_attendance_sessions
        ADD COLUMN IF NOT EXISTS check_in_captured_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS check_in_address VARCHAR(200),
        ADD COLUMN IF NOT EXISTS check_in_geofence VARCHAR(20),
        ADD COLUMN IF NOT EXISTS check_out_latitude NUMERIC(9, 6),
        ADD COLUMN IF NOT EXISTS check_out_longitude NUMERIC(9, 6),
        ADD COLUMN IF NOT EXISTS check_out_accuracy_m NUMERIC(8, 1),
        ADD COLUMN IF NOT EXISTS check_out_captured_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS check_out_address VARCHAR(200),
        ADD COLUMN IF NOT EXISTS check_out_geofence VARCHAR(20);
    DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_sessions_location_chk') THEN
            ALTER TABLE staff_attendance_sessions ADD CONSTRAINT staff_sessions_location_chk CHECK (
                (check_in_latitude IS NULL OR check_in_latitude BETWEEN -90 AND 90) AND (check_in_longitude IS NULL OR check_in_longitude BETWEEN -180 AND 180)
                AND (check_out_latitude IS NULL OR check_out_latitude BETWEEN -90 AND 90) AND (check_out_longitude IS NULL OR check_out_longitude BETWEEN -180 AND 180)
                AND (check_in_accuracy_m IS NULL OR check_in_accuracy_m >= 0) AND (check_out_accuracy_m IS NULL OR check_out_accuracy_m >= 0)
                AND ((check_in_latitude IS NULL) = (check_in_longitude IS NULL)) AND ((check_out_latitude IS NULL) = (check_out_longitude IS NULL))) NOT VALID;
        END IF;
    END $$;
    -- Per press, never copied between check-in and check-out: the browser-reported device, the estimated (reverse-geocoded)
    -- address and the geofence decision as it stood at that moment. Rows from before these columns stay NULL.
    ALTER TABLE staff_attendance_sessions
        ADD COLUMN IF NOT EXISTS check_in_device JSONB,
        ADD COLUMN IF NOT EXISTS check_out_device JSONB,
        ADD COLUMN IF NOT EXISTS check_in_geocode JSONB,
        ADD COLUMN IF NOT EXISTS check_out_geocode JSONB,
        ADD COLUMN IF NOT EXISTS check_in_fence JSONB,
        ADD COLUMN IF NOT EXISTS check_out_fence JSONB;
    CREATE INDEX IF NOT EXISTS staff_sessions_date_user_idx ON staff_attendance_sessions (work_date, user_id);

    -- Append-only administrator corrections. The latest row for (user, date) decides the day's classification; the original
    -- session is untouched and the previous values are kept in the row.
    CREATE TABLE IF NOT EXISTS staff_attendance_corrections (
        id BIGSERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        work_date DATE NOT NULL,
        classification VARCHAR(20) NOT NULL CHECK (classification IN ('present', 'absent', 'half_day')),
        corrected_check_out_at TIMESTAMPTZ,
        reason VARCHAR(300) NOT NULL,
        original JSONB NOT NULL DEFAULT '{}'::jsonb,
        corrected_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS staff_corrections_day_idx ON staff_attendance_corrections (user_id, work_date, id DESC);

    -- Weekly offs are configuration, empty until an administrator sets them (0 = Sunday ... 6 = Saturday). Holidays likewise.
    CREATE TABLE IF NOT EXISTS staff_attendance_policy (
        id INT PRIMARY KEY CHECK (id = 1),
        weekly_off_days SMALLINT[] NOT NULL DEFAULT '{}',
        updated_by INT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    INSERT INTO staff_attendance_policy (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

    CREATE TABLE IF NOT EXISTS staff_holidays (
        id SERIAL PRIMARY KEY,
        holiday_date DATE NOT NULL UNIQUE,
        name VARCHAR(120) NOT NULL,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE IF NOT EXISTS leave_requests (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        leave_type VARCHAR(30) NOT NULL CHECK (leave_type IN ('casual', 'sick', 'earned', 'unpaid', 'other')),
        from_date DATE NOT NULL,
        to_date DATE NOT NULL,
        half_day BOOLEAN NOT NULL DEFAULT false,
        days NUMERIC(6, 1) NOT NULL CHECK (days > 0),
        reason VARCHAR(500) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
        pay_class VARCHAR(10) CHECK (pay_class IN ('paid', 'unpaid')),
        reviewed_by INT REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at TIMESTAMPTZ,
        review_notes VARCHAR(300),
        cancelled_at TIMESTAMPTZ,
        client_request_id VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT leave_dates_check CHECK (to_date >= from_date),
        CONSTRAINT leave_half_day_check CHECK (NOT half_day OR from_date = to_date),
        CONSTRAINT leave_approved_check CHECK (status <> 'approved' OR (pay_class IS NOT NULL AND reviewed_at IS NOT NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS leave_request_uidx ON leave_requests (user_id, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS leave_user_idx ON leave_requests (user_id, from_date);
    CREATE INDEX IF NOT EXISTS leave_status_idx ON leave_requests (status, created_at);

`;
