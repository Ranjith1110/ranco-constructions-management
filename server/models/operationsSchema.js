// Project Management Phase 2: shared financial ledger, Change Orders, Labour, Subcontractors, Assets.
// Everything here is additive and idempotent (IF NOT EXISTS, NOT VALID checks); nothing is dropped or rewritten.
//
// CONVENTION: projects.budget is the ORIGINAL CONTRACT / BUDGET BASELINE. It is never overwritten when a Change Order
// is approved; the revised contract value is always computed as budget + approved variations.
//
// project_finance is the ONE project cash ledger. Legacy rows (entry_type income/expense) stay valid; new rows add a
// voucher number, a category and a (source_module, source_id) reference that is UNIQUE, so one source payment can never
// produce two ledger entries.
export const financeSchemaSQL = `
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS actual_end DATE, ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
    ALTER TABLE project_finance
        ADD COLUMN IF NOT EXISTS voucher_no VARCHAR(30),
        ADD COLUMN IF NOT EXISTS category VARCHAR(30),
        ADD COLUMN IF NOT EXISTS source_module VARCHAR(40),
        ADD COLUMN IF NOT EXISTS source_id INT,
        ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(30),
        ADD COLUMN IF NOT EXISTS reference VARCHAR(100),
        ADD COLUMN IF NOT EXISTS recorded_by INT REFERENCES users(id) ON DELETE SET NULL;
    CREATE SEQUENCE IF NOT EXISTS finance_voucher_seq;
    CREATE UNIQUE INDEX IF NOT EXISTS project_finance_voucher_uidx ON project_finance (voucher_no) WHERE voucher_no IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS project_finance_source_uidx ON project_finance (source_module, source_id) WHERE source_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS project_finance_project_idx ON project_finance (project_id, entry_date, id);
    DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'project_finance_amount_positive') THEN
            ALTER TABLE project_finance ADD CONSTRAINT project_finance_amount_positive CHECK (amount > 0) NOT VALID;
        END IF;
    END $$;
`;

export const changeOrderSchemaSQL = `
    CREATE TABLE IF NOT EXISTS change_orders (
        id SERIAL PRIMARY KEY,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        seq INT NOT NULL,
        ref VARCHAR(40) NOT NULL UNIQUE,
        title VARCHAR(200) NOT NULL,
        category VARCHAR(40) NOT NULL DEFAULT 'Other',
        phase_id INT,
        scope_description TEXT,
        status VARCHAR(30) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_review', 'approved', 'rejected', 'revision_requested')),
        current_version INT NOT NULL DEFAULT 1,
        current_amount NUMERIC(14, 2) NOT NULL,
        current_time_impact INT NOT NULL DEFAULT 0,
        approved_version INT,
        approved_amount NUMERIC(14, 2),
        approved_time_impact INT,
        approved_by INT REFERENCES users(id) ON DELETE SET NULL,
        approved_at TIMESTAMPTZ,
        approval_note TEXT,
        rejected_reason TEXT,
        revision_comment TEXT,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        updated_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        version INT NOT NULL DEFAULT 1,
        client_request_id VARCHAR(64),
        UNIQUE (project_id, seq),
        CONSTRAINT change_orders_phase_fk FOREIGN KEY (phase_id, project_id) REFERENCES project_phases (id, project_id) ON DELETE RESTRICT,
        CONSTRAINT change_orders_approved_chk CHECK (status <> 'approved' OR (approved_amount IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS change_orders_project_idx ON change_orders (project_id, seq);
    CREATE UNIQUE INDEX IF NOT EXISTS change_orders_request_uidx ON change_orders (created_by, client_request_id) WHERE client_request_id IS NOT NULL;

    -- One row per estimate version. A version is never edited after it has been submitted.
    CREATE TABLE IF NOT EXISTS change_order_estimates (
        id SERIAL PRIMARY KEY,
        change_order_id INT NOT NULL REFERENCES change_orders(id) ON DELETE CASCADE,
        version_no INT NOT NULL,
        amount NUMERIC(14, 2) NOT NULL,
        time_impact_days INT NOT NULL DEFAULT 0,
        scope_notes TEXT,
        reason TEXT,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        UNIQUE (change_order_id, version_no)
    );

    CREATE TABLE IF NOT EXISTS change_order_activities (
        id SERIAL PRIMARY KEY,
        change_order_id INT NOT NULL REFERENCES change_orders(id) ON DELETE CASCADE,
        action VARCHAR(40) NOT NULL,
        from_status VARCHAR(30),
        to_status VARCHAR(30),
        note TEXT,
        actor_id INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS change_order_activities_idx ON change_order_activities (change_order_id, id);

    CREATE TABLE IF NOT EXISTS change_order_attachments (
        id SERIAL PRIMARY KEY,
        change_order_id INT NOT NULL REFERENCES change_orders(id) ON DELETE CASCADE,
        original_filename VARCHAR(255) NOT NULL,
        storage_key VARCHAR(255) NOT NULL UNIQUE,
        mime_type VARCHAR(100) NOT NULL,
        file_size INT NOT NULL CHECK (file_size > 0),
        uploaded_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS change_order_attachments_idx ON change_order_attachments (change_order_id);

    -- Money actually received from the client against an approved change order. Each receipt owns exactly one ledger entry.
    CREATE TABLE IF NOT EXISTS change_order_receipts (
        id SERIAL PRIMARY KEY,
        change_order_id INT NOT NULL REFERENCES change_orders(id) ON DELETE RESTRICT,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
        paid_on DATE NOT NULL,
        payment_mode VARCHAR(30) NOT NULL,
        reference VARCHAR(100),
        notes TEXT,
        voucher_no VARCHAR(30),
        recorded_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        client_request_id VARCHAR(64)
    );
    CREATE INDEX IF NOT EXISTS change_order_receipts_idx ON change_order_receipts (change_order_id, id);
    CREATE UNIQUE INDEX IF NOT EXISTS change_order_receipts_request_uidx ON change_order_receipts (change_order_id, client_request_id) WHERE client_request_id IS NOT NULL;
`;

// ---- Labour ---------------------------------------------------------------------------------------------------------
// Workers are construction labour, NOT application users: there is no login and no users row. A worker master record is
// reusable across projects; each project engagement is an assignment (joining / end date). Wages are effective-dated and
// every attendance row keeps a SNAPSHOT of the rate and amount earned, so a later rate change never rewrites history.
// UNIQUE (worker_id, work_date) means one worker earns at most one day's wage per calendar day across ALL projects.
export const labourSchemaSQL = `
    CREATE TABLE IF NOT EXISTS labour_categories (
        id SERIAL PRIMARY KEY,
        name VARCHAR(80) NOT NULL,
        name_key VARCHAR(80) NOT NULL UNIQUE,
        default_wage_type VARCHAR(20) NOT NULL DEFAULT 'daily',
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE IF NOT EXISTS labour_workers (
        id SERIAL PRIMARY KEY,
        name VARCHAR(150) NOT NULL,
        phone VARCHAR(30),
        phone_key VARCHAR(20),
        category_id INT REFERENCES labour_categories(id) ON DELETE RESTRICT,
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        version INT NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX IF NOT EXISTS labour_workers_phone_uidx ON labour_workers (phone_key) WHERE phone_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS project_labour_assignments (
        id SERIAL PRIMARY KEY,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        worker_id INT NOT NULL REFERENCES labour_workers(id) ON DELETE RESTRICT,
        joining_date DATE NOT NULL,
        end_date DATE,
        wage_type VARCHAR(20) NOT NULL DEFAULT 'daily' CHECK (wage_type IN ('daily')),
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        ended_by INT REFERENCES users(id) ON DELETE SET NULL,
        version INT NOT NULL DEFAULT 1,
        client_request_id VARCHAR(64),
        CONSTRAINT pla_dates_chk CHECK (end_date IS NULL OR end_date >= joining_date),
        UNIQUE (id, project_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS pla_active_uidx ON project_labour_assignments (project_id, worker_id) WHERE status = 'active';
    CREATE UNIQUE INDEX IF NOT EXISTS pla_request_uidx ON project_labour_assignments (created_by, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS pla_project_idx ON project_labour_assignments (project_id, status);

    CREATE TABLE IF NOT EXISTS labour_wage_rates (
        id SERIAL PRIMARY KEY,
        assignment_id INT NOT NULL REFERENCES project_labour_assignments(id) ON DELETE RESTRICT,
        effective_from DATE NOT NULL,
        daily_wage NUMERIC(12, 2) NOT NULL CHECK (daily_wage >= 0),
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        UNIQUE (assignment_id, effective_from)
    );

    CREATE TABLE IF NOT EXISTS labour_attendance (
        id SERIAL PRIMARY KEY,
        assignment_id INT NOT NULL REFERENCES project_labour_assignments(id) ON DELETE RESTRICT,
        worker_id INT NOT NULL REFERENCES labour_workers(id) ON DELETE RESTRICT,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        work_date DATE NOT NULL,
        status VARCHAR(10) NOT NULL CHECK (status IN ('present', 'half', 'absent', 'leave')),
        wage_factor NUMERIC(3, 2) NOT NULL CHECK (wage_factor BETWEEN 0 AND 1),
        daily_wage NUMERIC(12, 2) NOT NULL,
        earned NUMERIC(14, 2) NOT NULL CHECK (earned >= 0),
        marked_by INT REFERENCES users(id) ON DELETE SET NULL,
        marked_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_by INT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        UNIQUE (worker_id, work_date),
        CONSTRAINT labour_attendance_assignment_fk FOREIGN KEY (assignment_id, project_id) REFERENCES project_labour_assignments (id, project_id)
    );
    CREATE INDEX IF NOT EXISTS labour_attendance_assignment_idx ON labour_attendance (assignment_id, work_date);

    CREATE TABLE IF NOT EXISTS labour_attendance_history (
        id SERIAL PRIMARY KEY,
        attendance_id INT NOT NULL REFERENCES labour_attendance(id) ON DELETE RESTRICT,
        old_status VARCHAR(10),
        new_status VARCHAR(10) NOT NULL,
        old_earned NUMERIC(14, 2),
        new_earned NUMERIC(14, 2) NOT NULL,
        changed_by INT REFERENCES users(id) ON DELETE SET NULL,
        changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE IF NOT EXISTS labour_payments (
        id SERIAL PRIMARY KEY,
        assignment_id INT NOT NULL REFERENCES project_labour_assignments(id) ON DELETE RESTRICT,
        worker_id INT NOT NULL REFERENCES labour_workers(id) ON DELETE RESTRICT,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
        payment_type VARCHAR(20) NOT NULL CHECK (payment_type IN ('advance', 'partial', 'full')),
        paid_on DATE NOT NULL,
        payment_mode VARCHAR(30) NOT NULL,
        reference VARCHAR(100),
        notes TEXT,
        voucher_no VARCHAR(30),
        recorded_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        client_request_id VARCHAR(64),
        CONSTRAINT labour_payments_assignment_fk FOREIGN KEY (assignment_id, project_id) REFERENCES project_labour_assignments (id, project_id)
    );
    CREATE INDEX IF NOT EXISTS labour_payments_assignment_idx ON labour_payments (assignment_id, paid_on, id);
    CREATE UNIQUE INDEX IF NOT EXISTS labour_payments_request_uidx ON labour_payments (assignment_id, client_request_id) WHERE client_request_id IS NOT NULL;

    -- Crew of a phase = project labour assignments. Removal keeps the row (removed_at) so assignment history survives.
    CREATE TABLE IF NOT EXISTS phase_crew_assignments (
        id SERIAL PRIMARY KEY,
        phase_id INT NOT NULL,
        project_id INT NOT NULL,
        assignment_id INT NOT NULL,
        assigned_by INT REFERENCES users(id) ON DELETE SET NULL,
        assigned_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        removed_at TIMESTAMPTZ,
        removed_by INT REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT phase_crew_phase_fk FOREIGN KEY (phase_id, project_id) REFERENCES project_phases (id, project_id) ON DELETE RESTRICT,
        CONSTRAINT phase_crew_assignment_fk FOREIGN KEY (assignment_id, project_id) REFERENCES project_labour_assignments (id, project_id) ON DELETE RESTRICT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS phase_crew_active_uidx ON phase_crew_assignments (phase_id, assignment_id) WHERE removed_at IS NULL;

    -- Field Operations (additive): categories can be deactivated instead of deleted; attendance corrections may carry a reason;
    -- reporting looks attendance up by project and date.
    ALTER TABLE labour_categories ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE labour_categories ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
    ALTER TABLE labour_attendance_history ADD COLUMN IF NOT EXISTS reason VARCHAR(300);
    CREATE INDEX IF NOT EXISTS labour_attendance_project_date_idx ON labour_attendance (project_id, work_date);
    CREATE INDEX IF NOT EXISTS labour_attendance_date_idx ON labour_attendance (work_date);
    CREATE INDEX IF NOT EXISTS labour_attendance_history_att_idx ON labour_attendance_history (attendance_id, changed_at);
    CREATE INDEX IF NOT EXISTS labour_workers_name_idx ON labour_workers (lower(name));
    ALTER TABLE labour_workers ADD COLUMN IF NOT EXISTS client_request_id VARCHAR(64);
    CREATE UNIQUE INDEX IF NOT EXISTS labour_workers_request_uidx ON labour_workers (created_by, client_request_id) WHERE client_request_id IS NOT NULL;
`;

// Minimal persistent vendor master (business records, NOT login accounts) + subcontract contracts and payments.
export const subcontractSchemaSQL = `
    CREATE TABLE IF NOT EXISTS vendors (
        id SERIAL PRIMARY KEY,
        name VARCHAR(200) NOT NULL,
        name_key VARCHAR(200) NOT NULL UNIQUE,
        trade VARCHAR(100),
        contact_person VARCHAR(150),
        phone VARCHAR(30),
        email VARCHAR(150),
        address TEXT,
        insurance_provider VARCHAR(150),
        insurance_policy_no VARCHAR(100),
        insurance_expiry DATE,
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        version INT NOT NULL DEFAULT 1,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE TABLE IF NOT EXISTS subcontracts (
        id SERIAL PRIMARY KEY,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        seq INT NOT NULL,
        ref VARCHAR(40) NOT NULL UNIQUE,
        vendor_id INT NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
        phase_id INT,
        scope TEXT,
        contract_value NUMERIC(14,2) NOT NULL CHECK (contract_value > 0),
        planned_start DATE,
        planned_end DATE,
        status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'executed', 'in_progress', 'completed', 'closed')),
        executed_at TIMESTAMPTZ,
        executed_by INT REFERENCES users(id) ON DELETE SET NULL,
        insurance_expiry_at_execution DATE,
        document_name VARCHAR(255),
        document_key VARCHAR(255),
        document_mime VARCHAR(100),
        document_size INT,
        version INT NOT NULL DEFAULT 1,
        client_request_id VARCHAR(64),
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        UNIQUE (project_id, seq),
        UNIQUE (id, project_id),
        FOREIGN KEY (phase_id, project_id) REFERENCES project_phases (id, project_id) ON DELETE RESTRICT,
        CHECK (planned_end IS NULL OR planned_start IS NULL OR planned_end >= planned_start)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS subcontracts_request_uidx ON subcontracts (created_by, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS subcontract_history (
        id SERIAL PRIMARY KEY,
        subcontract_id INT NOT NULL REFERENCES subcontracts(id) ON DELETE RESTRICT,
        event VARCHAR(40) NOT NULL,
        detail JSONB,
        actor_id INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE TABLE IF NOT EXISTS subcontract_payments (
        id SERIAL PRIMARY KEY,
        subcontract_id INT NOT NULL REFERENCES subcontracts(id) ON DELETE RESTRICT,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
        payment_type VARCHAR(10) NOT NULL CHECK (payment_type IN ('advance', 'partial', 'final')),
        paid_on DATE NOT NULL,
        payment_mode VARCHAR(30) NOT NULL,
        reference VARCHAR(100),
        notes TEXT,
        voucher_no VARCHAR(30),
        client_request_id VARCHAR(64),
        recorded_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS subcontract_payments_request_uidx ON subcontract_payments (subcontract_id, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS subcontracts_project_idx ON subcontracts (project_id, seq);
`;

// Assets: ONE centralized register. Project Equipment is a view over deployments; usage, maintenance and cost are shared.
export const assetSchemaSQL = `
    CREATE SEQUENCE IF NOT EXISTS asset_code_seq;
    CREATE TABLE IF NOT EXISTS assets (
        id SERIAL PRIMARY KEY,
        asset_code VARCHAR(20) NOT NULL UNIQUE,
        name VARCHAR(200) NOT NULL,
        category VARCHAR(100),
        equipment_type VARCHAR(100),
        make VARCHAR(100),
        model VARCHAR(100),
        registration_no VARCHAR(60),
        serial_no VARCHAR(100),
        ownership VARCHAR(10) NOT NULL DEFAULT 'owned' CHECK (ownership IN ('owned', 'rented', 'leased')),
        purchase_date DATE,
        purchase_value NUMERIC(14,2) CHECK (purchase_value IS NULL OR purchase_value >= 0),
        rental_rate NUMERIC(12,2) CHECK (rental_rate IS NULL OR rental_rate >= 0),
        rental_unit VARCHAR(10) CHECK (rental_unit IS NULL OR rental_unit IN ('hour', 'day', 'fixed')),
        included_hours NUMERIC(5,2) CHECK (included_hours IS NULL OR (included_hours > 0 AND included_hours <= 24)),
        overtime_rate NUMERIC(12,2) CHECK (overtime_rate IS NULL OR overtime_rate >= 0),
        fuel_included BOOLEAN NOT NULL DEFAULT FALSE,
        current_location VARCHAR(200),
        hour_meter NUMERIC(12,1) NOT NULL DEFAULT 0 CHECK (hour_meter >= 0),
        status VARCHAR(20) NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'deployed', 'maintenance', 'inactive', 'retired')),
        notes TEXT,
        version INT NOT NULL DEFAULT 1,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS assets_registration_uidx ON assets (LOWER(registration_no)) WHERE registration_no IS NOT NULL;
    CREATE TABLE IF NOT EXISTS asset_deployments (
        id SERIAL PRIMARY KEY,
        asset_id INT NOT NULL REFERENCES assets(id) ON DELETE RESTRICT,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        deployed_on DATE NOT NULL,
        expected_return DATE,
        returned_on DATE,
        status VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'returned')),
        initial_meter NUMERIC(12,1) NOT NULL DEFAULT 0,
        return_meter NUMERIC(12,1),
        ownership VARCHAR(10) NOT NULL,
        rental_rate NUMERIC(12,2),
        rental_unit VARCHAR(10),
        included_hours NUMERIC(5,2),
        overtime_rate NUMERIC(12,2),
        fuel_included BOOLEAN NOT NULL DEFAULT FALSE,
        responsible_user_id INT REFERENCES users(id) ON DELETE SET NULL,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        returned_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        UNIQUE (id, project_id),
        CHECK (returned_on IS NULL OR returned_on >= deployed_on),
        CHECK (expected_return IS NULL OR expected_return >= deployed_on)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS asset_deployments_active_uidx ON asset_deployments (asset_id) WHERE status = 'active';
    CREATE INDEX IF NOT EXISTS asset_deployments_project_idx ON asset_deployments (project_id, status);
    CREATE TABLE IF NOT EXISTS asset_cost_postings (
        id SERIAL PRIMARY KEY,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        asset_id INT REFERENCES assets(id) ON DELETE RESTRICT,
        amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
        paid_on DATE NOT NULL,
        payment_mode VARCHAR(30) NOT NULL,
        reference VARCHAR(100),
        voucher_no VARCHAR(30),
        client_request_id VARCHAR(64),
        posted_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS asset_postings_request_uidx ON asset_cost_postings (posted_by, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS asset_usage (
        id SERIAL PRIMARY KEY,
        asset_id INT NOT NULL REFERENCES assets(id) ON DELETE RESTRICT,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        deployment_id INT NOT NULL,
        phase_id INT,
        usage_date DATE NOT NULL,
        operator_name VARCHAR(150),
        meter_start NUMERIC(12,1),
        meter_end NUMERIC(12,1),
        hours_worked NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (hours_worked >= 0 AND hours_worked <= 24),
        idle_hours NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (idle_hours >= 0 AND idle_hours <= 24),
        breakdown_hours NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (breakdown_hours >= 0 AND breakdown_hours <= 24),
        fuel_litres NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (fuel_litres >= 0),
        fuel_cost NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (fuel_cost >= 0),
        variance_reason TEXT,
        remarks TEXT,
        status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        rejection_reason TEXT,
        overtime_hours NUMERIC(6,2),
        rental_cost NUMERIC(14,2),
        fuel_charge NUMERIC(14,2),
        total_cost NUMERIC(14,2),
        posting_id INT REFERENCES asset_cost_postings(id) ON DELETE RESTRICT,
        submitted_by INT REFERENCES users(id) ON DELETE SET NULL,
        reviewed_by INT REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at TIMESTAMPTZ,
        version INT NOT NULL DEFAULT 1,
        client_request_id VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        FOREIGN KEY (deployment_id, project_id) REFERENCES asset_deployments (id, project_id) ON DELETE RESTRICT,
        FOREIGN KEY (phase_id, project_id) REFERENCES project_phases (id, project_id) ON DELETE RESTRICT,
        CHECK (meter_end IS NULL OR meter_start IS NULL OR meter_end >= meter_start)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS asset_usage_day_uidx ON asset_usage (asset_id, usage_date) WHERE status <> 'rejected';
    CREATE UNIQUE INDEX IF NOT EXISTS asset_usage_request_uidx ON asset_usage (submitted_by, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS asset_usage_project_idx ON asset_usage (project_id, usage_date);
    CREATE TABLE IF NOT EXISTS asset_maintenance (
        id SERIAL PRIMARY KEY,
        asset_id INT NOT NULL REFERENCES assets(id) ON DELETE RESTRICT,
        project_id INT REFERENCES projects(id) ON DELETE RESTRICT,
        usage_id INT UNIQUE REFERENCES asset_usage(id) ON DELETE RESTRICT,
        maintenance_type VARCHAR(20) NOT NULL CHECK (maintenance_type IN ('scheduled', 'preventive', 'breakdown', 'repair', 'service')),
        issue TEXT,
        maintenance_date DATE NOT NULL,
        service_provider VARCHAR(150),
        estimated_cost NUMERIC(12,2) CHECK (estimated_cost IS NULL OR estimated_cost >= 0),
        actual_cost NUMERIC(12,2) CHECK (actual_cost IS NULL OR actual_cost >= 0),
        meter_reading NUMERIC(12,1),
        status VARCHAR(15) NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
        notes TEXT,
        completed_on DATE,
        posting_id INT REFERENCES asset_cost_postings(id) ON DELETE RESTRICT,
        version INT NOT NULL DEFAULT 1,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS asset_maintenance_asset_idx ON asset_maintenance (asset_id, maintenance_date);
`;
