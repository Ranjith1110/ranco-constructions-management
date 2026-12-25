import { languageSchemaSQL } from './languageSchema.js';
import { auditSchemaSQL } from './auditSchema.js';
import { procurementSchemaSQL } from './procurementSchema.js';
import { estimatesSchemaSQL } from './estimatesSchema.js';
import { seedBuiltinTemplates } from './builtinTemplates.js';
import pool from '../config/db.js';
import { projectFinanceSchemaSQL } from './projectFinanceSchema.js';
import { payrollSchemaSQL } from './payrollSchema.js';
import { inventorySchemaSQL } from './inventorySchema.js';
import { notificationSchemaSQL } from './notificationSchema.js';
import { companySchemaSQL } from './companySchema.js';
import { attendanceSchemaSQL } from './attendanceSchema.js';
import { changeOrderSchemaSQL, financeSchemaSQL, labourSchemaSQL, subcontractSchemaSQL, assetSchemaSQL } from './operationsSchema.js';
import { companyPermissionSchemaSQL, permissionSchemaSQL } from './permissionSchema.js';
import { themeSchemaSQL } from './themeSchema.js';
import { companyBrandingSchemaSQL } from './companyBrandingSchema.js';
import { searchSchemaSQL } from './searchSchema.js';

const SCHEMA_LOCK_KEY = 727274002;

export const initSchema = async () => {
    const schemaSQL = `
        CREATE TABLE IF NOT EXISTS users (
            id SERIAL PRIMARY KEY,
            name VARCHAR(120) NOT NULL,
            email VARCHAR(150) UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            role VARCHAR(50) NOT NULL DEFAULT 'site_engineer',
            phone VARCHAR(30),
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS projects (
            id SERIAL PRIMARY KEY,
            name VARCHAR(200) NOT NULL,
            client_name VARCHAR(150) NOT NULL,
            site_engineer VARCHAR(150),
            location VARCHAR(255),
            budget NUMERIC(14, 2) NOT NULL DEFAULT 0,
            planned_start DATE,
            planned_end DATE,
            status VARCHAR(40) NOT NULL DEFAULT 'Planning',
            stage VARCHAR(80) DEFAULT 'No Phases',
            progress INT NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
            description TEXT,
            created_by INT REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS project_subcontractors (
            id SERIAL PRIMARY KEY,
            project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            type VARCHAR(120) NOT NULL,
            firm VARCHAR(150),
            allocated NUMERIC(14, 2) NOT NULL DEFAULT 0,
            materials TEXT[] DEFAULT '{}',
            notes TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS leads (
            id SERIAL PRIMARY KEY,
            name VARCHAR(150) NOT NULL,
            phone VARCHAR(30),
            email VARCHAR(150),
            company VARCHAR(150),
            location VARCHAR(200),
            project_type VARCHAR(100),
            budget NUMERIC(14, 2) DEFAULT 0,
            source VARCHAR(60) DEFAULT 'Walk-in',
            priority VARCHAR(30) DEFAULT 'Medium',
            assigned_to VARCHAR(120) DEFAULT 'Unassigned',
            stage VARCHAR(40) NOT NULL DEFAULT 'new',
            next_follow_up DATE,
            requirement TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS lead_activities (
            id SERIAL PRIMARY KEY,
            lead_id INT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
            activity_type VARCHAR(40) NOT NULL,
            notes TEXT NOT NULL,
            next_follow_up DATE,
            logged_by VARCHAR(120),
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS project_finance (
            id SERIAL PRIMARY KEY,
            project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            entry_type VARCHAR(20) NOT NULL CHECK (entry_type IN ('income', 'expense')),
            phase VARCHAR(120),
            source VARCHAR(60),
            vendor_or_party VARCHAR(150),
            payment_type VARCHAR(40) DEFAULT 'Partial Payment',
            amount NUMERIC(14, 2) NOT NULL,
            balance NUMERIC(14, 2) DEFAULT 0,
            description TEXT,
            entry_date DATE DEFAULT CURRENT_DATE,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS project_procurement (
            id SERIAL PRIMARY KEY,
            project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            vendor_name VARCHAR(150) NOT NULL,
            code VARCHAR(60),
            commitment_type VARCHAR(60) DEFAULT 'Subcontract',
            cost_code VARCHAR(80),
            original_amount NUMERIC(14, 2) DEFAULT 0,
            committed_amount NUMERIC(14, 2) DEFAULT 0,
            status VARCHAR(40) DEFAULT 'Executed',
            valid_until DATE,
            line_items JSONB DEFAULT '[]'::jsonb,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    `;

    // Lead Management additions. Everything is additive and idempotent: existing rows are kept, nothing is dropped.
    // New constraints are NOT VALID so legacy rows that predate them cannot make start-up fail; they apply to all new writes.
    const leadSchemaSQL = `
        CREATE TABLE IF NOT EXISTS clients (
            id SERIAL PRIMARY KEY,
            name VARCHAR(150) NOT NULL,
            company VARCHAR(150),
            email VARCHAR(150),
            phone VARCHAR(30),
            address VARCHAR(255),
            status VARCHAR(20) NOT NULL DEFAULT 'Active',
            source_lead_id INT,
            created_by INT REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
        );

        DO $$
        BEGIN
            -- leads / lead_activities were created with TIMESTAMP (no zone); convert once so instants are unambiguous.
            IF (SELECT data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'leads' AND column_name = 'created_at') = 'timestamp without time zone' THEN
                ALTER TABLE leads
                    ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at AT TIME ZONE current_setting('TimeZone'),
                    ALTER COLUMN updated_at TYPE TIMESTAMPTZ USING updated_at AT TIME ZONE current_setting('TimeZone');
            END IF;
            IF (SELECT data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'lead_activities' AND column_name = 'created_at') = 'timestamp without time zone' THEN
                ALTER TABLE lead_activities
                    ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at AT TIME ZONE current_setting('TimeZone');
            END IF;
            -- The follow-up moved from a DATE to an exact instant. Carry old dates over exactly once (09:00 business time).
            IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'leads' AND column_name = 'next_follow_up_at') THEN
                ALTER TABLE leads ADD COLUMN next_follow_up_at TIMESTAMPTZ;
                UPDATE leads SET next_follow_up_at = (next_follow_up::timestamp + TIME '09:00') AT TIME ZONE 'Asia/Kolkata'
                    WHERE next_follow_up IS NOT NULL;
            END IF;
        END $$;

        ALTER TABLE leads
            ADD COLUMN IF NOT EXISTS owner_id INT REFERENCES users(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS last_contacted_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS converted_client_id INT REFERENCES clients(id) ON DELETE RESTRICT,
            ADD COLUMN IF NOT EXISTS converted_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS converted_by INT REFERENCES users(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS lost_reason TEXT,
            ADD COLUMN IF NOT EXISTS lost_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS created_by INT REFERENCES users(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS updated_by INT REFERENCES users(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS deleted_by INT REFERENCES users(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1,
            ADD COLUMN IF NOT EXISTS client_request_id VARCHAR(80);

        ALTER TABLE lead_activities
            ADD COLUMN IF NOT EXISTS event_type VARCHAR(40) NOT NULL DEFAULT 'activity',
            ADD COLUMN IF NOT EXISTS title VARCHAR(150),
            ADD COLUMN IF NOT EXISTS previous_value VARCHAR(200),
            ADD COLUMN IF NOT EXISTS new_value VARCHAR(200),
            ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
            ADD COLUMN IF NOT EXISTS performed_by INT REFERENCES users(id) ON DELETE SET NULL;

        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_stage_check') THEN
                ALTER TABLE leads ADD CONSTRAINT leads_stage_check
                    CHECK (stage IN ('new', 'contacted', 'qualified', 'site_visit', 'proposal_sent', 'negotiation', 'won', 'lost')) NOT VALID;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_priority_check') THEN
                ALTER TABLE leads ADD CONSTRAINT leads_priority_check CHECK (priority IN ('High', 'Medium', 'Low')) NOT VALID;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_budget_check') THEN
                ALTER TABLE leads ADD CONSTRAINT leads_budget_check CHECK (budget IS NULL OR budget >= 0) NOT VALID;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_won_requires_client_check') THEN
                ALTER TABLE leads ADD CONSTRAINT leads_won_requires_client_check
                    CHECK (stage <> 'won' OR converted_client_id IS NOT NULL) NOT VALID;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clients_source_lead_fk') THEN
                ALTER TABLE clients ADD CONSTRAINT clients_source_lead_fk
                    FOREIGN KEY (source_lead_id) REFERENCES leads(id) ON DELETE SET NULL;
            END IF;
        END $$;

        CREATE UNIQUE INDEX IF NOT EXISTS clients_source_lead_uidx ON clients (source_lead_id) WHERE source_lead_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS leads_client_request_uidx ON leads (created_by, client_request_id) WHERE client_request_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS leads_stage_idx ON leads (stage) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS leads_owner_idx ON leads (owner_id) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS leads_source_idx ON leads (source) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS leads_follow_up_idx ON leads (next_follow_up_at) WHERE deleted_at IS NULL AND next_follow_up_at IS NOT NULL;
        CREATE INDEX IF NOT EXISTS leads_created_idx ON leads (created_at DESC);
        CREATE INDEX IF NOT EXISTS leads_deleted_idx ON leads (deleted_at);
        CREATE INDEX IF NOT EXISTS lead_activities_lead_idx ON lead_activities (lead_id, id DESC);
    `;

    // Client Management additions. Additive and idempotent: existing clients keep every value and id. `origin` is only
    // set where the evidence is certain (a client with a source lead was created by conversion); older rows stay NULL
    // ("unknown") rather than being guessed. Constraints are NOT VALID so legacy rows cannot stop start-up.
    const clientDocumentSQL = `
        CREATE TABLE IF NOT EXISTS client_documents (
            id SERIAL PRIMARY KEY,
            client_id INT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
            original_filename VARCHAR(255) NOT NULL,
            storage_key VARCHAR(255) NOT NULL UNIQUE,
            mime_type VARCHAR(100) NOT NULL,
            file_size INT NOT NULL CHECK (file_size > 0),
            category VARCHAR(30) NOT NULL DEFAULT 'other' CHECK (category IN ('drawing', 'contract', 'permit', 'report', 'photo', 'other')),
            uploaded_by INT REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            deleted_at TIMESTAMPTZ,
            deleted_by INT REFERENCES users(id) ON DELETE SET NULL,
            client_request_id VARCHAR(64)
        );
        CREATE INDEX IF NOT EXISTS client_documents_client_idx ON client_documents (client_id, created_at DESC, id DESC) WHERE deleted_at IS NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS client_documents_request_uidx ON client_documents (uploaded_by, client_request_id) WHERE client_request_id IS NOT NULL;
    `;

    const clientSchemaSQL = `
        ALTER TABLE clients
            ADD COLUMN IF NOT EXISTS alternate_phone VARCHAR(30),
            ADD COLUMN IF NOT EXISTS city VARCHAR(100),
            ADD COLUMN IF NOT EXISTS state VARCHAR(100),
            ADD COLUMN IF NOT EXISTS postal_code VARCHAR(12),
            ADD COLUMN IF NOT EXISTS client_type VARCHAR(30),
            ADD COLUMN IF NOT EXISTS notes TEXT,
            ADD COLUMN IF NOT EXISTS origin VARCHAR(20),
            ADD COLUMN IF NOT EXISTS updated_by INT REFERENCES users(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1,
            ADD COLUMN IF NOT EXISTS client_request_id VARCHAR(80),
            ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL,
            ADD COLUMN IF NOT EXISTS deleted_by INT REFERENCES users(id) ON DELETE SET NULL;

        UPDATE clients SET origin = 'lead_conversion' WHERE origin IS NULL AND source_lead_id IS NOT NULL;

        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clients_origin_check') THEN
                ALTER TABLE clients ADD CONSTRAINT clients_origin_check CHECK (origin IS NULL OR origin IN ('direct', 'lead_conversion')) NOT VALID;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clients_status_check') THEN
                ALTER TABLE clients ADD CONSTRAINT clients_status_check CHECK (status IN ('Active', 'Inactive')) NOT VALID;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clients_type_check') THEN
                ALTER TABLE clients ADD CONSTRAINT clients_type_check CHECK (client_type IS NULL OR client_type IN ('Individual', 'Company', 'Government', 'Other')) NOT VALID;
            END IF;
        END $$;

        CREATE UNIQUE INDEX IF NOT EXISTS clients_request_uidx ON clients (created_by, client_request_id) WHERE client_request_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS clients_name_idx ON clients (lower(name));
        CREATE INDEX IF NOT EXISTS clients_origin_idx ON clients (origin);
        CREATE INDEX IF NOT EXISTS clients_deleted_idx ON clients (deleted_at);

        -- Public web enquiries have no signed-in author, so their repeat protection is keyed on the submission key alone.
        CREATE UNIQUE INDEX IF NOT EXISTS leads_public_request_uidx ON leads (client_request_id) WHERE created_by IS NULL AND client_request_id IS NOT NULL;

        -- One notification record per enquiry lead: the unique lead_id is what stops a duplicate email.
        CREATE TABLE IF NOT EXISTS enquiry_notifications (
            id SERIAL PRIMARY KEY,
            lead_id INT NOT NULL UNIQUE REFERENCES leads(id) ON DELETE CASCADE,
            status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
            attempts INT NOT NULL DEFAULT 0,
            last_error VARCHAR(200),
            sent_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
        );
        CREATE INDEX IF NOT EXISTS enquiry_notifications_open_idx ON enquiry_notifications (status) WHERE status IN ('pending', 'failed');
    `;

    // Authentication and user management additions. Additive and idempotent: no user, password or id is ever changed or removed.
    // Existing accounts become 'active' (the new column default), so everyone who could sign in before still can.
    // Constraints are NOT VALID so legacy rows cannot stop start-up; they apply to every new or updated row.
    const userSchemaSQL = `
        ALTER TABLE users
            ADD COLUMN IF NOT EXISTS designation VARCHAR(100),
            ADD COLUMN IF NOT EXISTS department VARCHAR(100),
            ADD COLUMN IF NOT EXISTS employee_id VARCHAR(50),
            ADD COLUMN IF NOT EXISTS joining_date DATE,
            ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active',
            ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
            ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS created_by INT REFERENCES users(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS updated_by INT REFERENCES users(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1;

        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_status_check') THEN
                ALTER TABLE users ADD CONSTRAINT users_status_check CHECK (status IN ('active', 'inactive')) NOT VALID;
            END IF;
            -- Replace the constraint only when it predates the super_admin role. Existing rows are untouched.
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_role_check' AND conrelid = 'users'::regclass AND pg_get_constraintdef(oid) LIKE '%super_admin%') THEN
                ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
                ALTER TABLE users ADD CONSTRAINT users_role_check
                    CHECK (role IN ('super_admin', 'admin', 'project_manager', 'site_engineer', 'accountant', 'procurement_officer', 'client', 'vendor')) NOT VALID;
            END IF;
            -- Email is already UNIQUE; this also makes it case-insensitive. Legacy rows that differ only by case would
            -- block the index, so that case is reported instead of failing start-up.
            BEGIN
                CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uidx ON users (lower(email));
            EXCEPTION WHEN unique_violation THEN
                RAISE NOTICE 'users_email_lower_uidx not created: existing emails differ only by letter case';
            END;
        END $$;

        CREATE UNIQUE INDEX IF NOT EXISTS users_employee_id_uidx ON users (lower(employee_id)) WHERE employee_id IS NOT NULL;
        -- Soft delete: a deleted user keeps their row (so lead owners, timelines and audit history stay attributable) but
        -- can no longer sign in and is hidden from every listing, count and assignment list.
        ALTER TABLE users
            ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS deleted_by INT REFERENCES users(id) ON DELETE SET NULL;
        CREATE INDEX IF NOT EXISTS users_deleted_at_idx ON users (deleted_at) WHERE deleted_at IS NOT NULL;
        CREATE INDEX IF NOT EXISTS users_role_idx ON users (role);
        CREATE INDEX IF NOT EXISTS users_status_idx ON users (status);

        -- One row per sign-in. The signed cookie/token only carries the row id, so a session can be revoked at any time
        -- (logout, deactivation, role change, password reset) and a revoked or expired one is refused by the server.
        CREATE TABLE IF NOT EXISTS auth_sessions (
            id UUID PRIMARY KEY,
            user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            expires_at TIMESTAMPTZ NOT NULL,
            revoked_at TIMESTAMPTZ,
            revoked_reason VARCHAR(40),
            user_agent VARCHAR(255)
        );
        CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions (user_id) WHERE revoked_at IS NULL;

        -- Minimal audit foundation for sign-in and account-management events. Never stores passwords or tokens.
        CREATE TABLE IF NOT EXISTS auth_audit_log (
            id BIGSERIAL PRIMARY KEY,
            event_type VARCHAR(60) NOT NULL,
            actor_id INT REFERENCES users(id) ON DELETE SET NULL,
            target_id INT REFERENCES users(id) ON DELETE SET NULL,
            detail JSONB NOT NULL DEFAULT '{}'::jsonb,
            ip VARCHAR(64),
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
        );
        CREATE INDEX IF NOT EXISTS auth_audit_log_created_idx ON auth_audit_log (created_at DESC);
        CREATE INDEX IF NOT EXISTS auth_audit_log_target_idx ON auth_audit_log (target_id);
    `;

    // Project Management. Additive: the legacy projects table keeps every column and row (finance, procurement and the
    // dashboard still read client_name / site_engineer / progress); proper relations and soft delete are added beside them.
    // Constraints are NOT VALID so legacy rows can never block start-up; they apply to every new write.
    const projectSchemaSQL = `
        ALTER TABLE projects
            ADD COLUMN IF NOT EXISTS client_id INT REFERENCES clients(id) ON DELETE RESTRICT,
            ADD COLUMN IF NOT EXISTS site_engineer_id INT REFERENCES users(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS latitude NUMERIC(9, 6),
            ADD COLUMN IF NOT EXISTS longitude NUMERIC(9, 6),
            ADD COLUMN IF NOT EXISTS actual_start DATE,
            ADD COLUMN IF NOT EXISTS updated_by INT REFERENCES users(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS deleted_by INT REFERENCES users(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1,
            ADD COLUMN IF NOT EXISTS client_request_id VARCHAR(64);

        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'projects_status_check') THEN
                ALTER TABLE projects ADD CONSTRAINT projects_status_check
                    CHECK (status IN ('Planning', 'Ongoing', 'On Hold', 'Completed', 'Cancelled')) NOT VALID;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'projects_budget_check') THEN
                ALTER TABLE projects ADD CONSTRAINT projects_budget_check CHECK (budget >= 0) NOT VALID;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'projects_dates_check') THEN
                ALTER TABLE projects ADD CONSTRAINT projects_dates_check
                    CHECK (planned_start IS NULL OR planned_end IS NULL OR planned_end >= planned_start) NOT VALID;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'projects_coordinates_check') THEN
                ALTER TABLE projects ADD CONSTRAINT projects_coordinates_check
                    CHECK ((latitude IS NULL OR latitude BETWEEN -90 AND 90) AND (longitude IS NULL OR longitude BETWEEN -180 AND 180)) NOT VALID;
            END IF;
        END $$;
        CREATE INDEX IF NOT EXISTS projects_live_idx ON projects (created_at DESC, id DESC) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS projects_client_idx ON projects (client_id) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS projects_engineer_idx ON projects (site_engineer_id) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS projects_status_idx ON projects (status) WHERE deleted_at IS NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS projects_request_uidx ON projects (created_by, client_request_id) WHERE client_request_id IS NOT NULL;

        -- A phase belongs to one project. progress / status / health are kept in step with the tracking history by the
        -- server (see services/projectPhaseService.js reconcilePhase). Phases are archived (deleted_at), never removed.
        -- UNIQUE (id, project_id) lets tracking updates and documents reference BOTH, so the database itself refuses a
        -- record that points at a phase of another project.
        CREATE TABLE IF NOT EXISTS project_phases (
            id SERIAL PRIMARY KEY,
            project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
            name VARCHAR(150) NOT NULL,
            description TEXT,
            sequence_order INT NOT NULL CHECK (sequence_order >= 1),
            planned_start DATE,
            planned_end DATE,
            actual_start DATE,
            actual_end DATE,
            status VARCHAR(20) NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'completed', 'on_hold')),
            progress NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
            initial_progress NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (initial_progress >= 0 AND initial_progress <= 100),
            health VARCHAR(20) CHECK (health IN ('on_track', 'delayed', 'blocked')),
            created_by INT REFERENCES users(id) ON DELETE SET NULL,
            updated_by INT REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            deleted_at TIMESTAMPTZ,
            version INT NOT NULL DEFAULT 1,
            CONSTRAINT project_phases_dates_check CHECK (planned_start IS NULL OR planned_end IS NULL OR planned_end >= planned_start),
            CONSTRAINT project_phases_id_project_uq UNIQUE (id, project_id)
        );
        CREATE INDEX IF NOT EXISTS project_phases_project_idx ON project_phases (project_id, sequence_order, id) WHERE deleted_at IS NULL;

        -- Progress history. The newest live row of a phase decides that phase's current progress. event_type 'manual' rows are
        -- written by Edit Phase so a manual change is part of the same history.
        CREATE TABLE IF NOT EXISTS project_tracking_updates (
            id SERIAL PRIMARY KEY,
            project_id INT NOT NULL,
            phase_id INT NOT NULL,
            event_type VARCHAR(10) NOT NULL DEFAULT 'update' CHECK (event_type IN ('update', 'manual')),
            description TEXT NOT NULL,
            reported_progress NUMERIC(5, 2) NOT NULL CHECK (reported_progress >= 0 AND reported_progress <= 100),
            tracking_status VARCHAR(20) NOT NULL DEFAULT 'on_track' CHECK (tracking_status IN ('on_track', 'delayed', 'blocked')),
            update_date DATE NOT NULL,
            created_by INT REFERENCES users(id) ON DELETE SET NULL,
            updated_by INT REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            deleted_at TIMESTAMPTZ,
            deleted_by INT REFERENCES users(id) ON DELETE SET NULL,
            version INT NOT NULL DEFAULT 1,
            client_request_id VARCHAR(64),
            CONSTRAINT project_tracking_phase_fk FOREIGN KEY (phase_id, project_id) REFERENCES project_phases (id, project_id) ON DELETE RESTRICT,
            CONSTRAINT project_tracking_id_project_uq UNIQUE (id, project_id)
        );
        CREATE INDEX IF NOT EXISTS project_tracking_feed_idx ON project_tracking_updates (project_id, created_at DESC, id DESC) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS project_tracking_phase_idx ON project_tracking_updates (phase_id, created_at DESC, id DESC) WHERE deleted_at IS NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS project_tracking_request_uidx ON project_tracking_updates (created_by, client_request_id) WHERE client_request_id IS NOT NULL;

        -- Photos of a progress update. Only metadata is stored; the file lives in the private upload directory under storage_key.
        CREATE TABLE IF NOT EXISTS project_tracking_attachments (
            id SERIAL PRIMARY KEY,
            update_id INT NOT NULL,
            project_id INT NOT NULL,
            original_filename VARCHAR(255) NOT NULL,
            storage_key VARCHAR(255) NOT NULL UNIQUE,
            mime_type VARCHAR(100) NOT NULL,
            file_size INT NOT NULL CHECK (file_size > 0),
            uploaded_by INT REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            deleted_at TIMESTAMPTZ,
            CONSTRAINT project_tracking_attachment_fk FOREIGN KEY (update_id, project_id) REFERENCES project_tracking_updates (id, project_id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS project_tracking_attachments_update_idx ON project_tracking_attachments (update_id) WHERE deleted_at IS NULL;

        CREATE TABLE IF NOT EXISTS project_documents (
            id SERIAL PRIMARY KEY,
            project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
            phase_id INT,
            original_filename VARCHAR(255) NOT NULL,
            storage_key VARCHAR(255) NOT NULL UNIQUE,
            mime_type VARCHAR(100) NOT NULL,
            file_size INT NOT NULL CHECK (file_size > 0),
            category VARCHAR(30) NOT NULL DEFAULT 'other' CHECK (category IN ('drawing', 'contract', 'permit', 'report', 'photo', 'other')),
            uploaded_by INT REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            deleted_at TIMESTAMPTZ,
            deleted_by INT REFERENCES users(id) ON DELETE SET NULL,
            client_request_id VARCHAR(64),
            CONSTRAINT project_documents_phase_fk FOREIGN KEY (phase_id, project_id) REFERENCES project_phases (id, project_id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS project_documents_project_idx ON project_documents (project_id, created_at DESC, id DESC) WHERE deleted_at IS NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS project_documents_request_uidx ON project_documents (uploaded_by, client_request_id) WHERE client_request_id IS NOT NULL;
    `;

    // Web enquiry form settings (single row): on/off switch, heading and an optional secret link key. link_key stays NULL until an admin
    // regenerates the link, so links that were already shared keep working. The key is a share token, not a credential.
    const webEnquirySQL = `
        CREATE TABLE IF NOT EXISTS web_enquiry_settings (
            id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
            enabled BOOLEAN NOT NULL DEFAULT TRUE,
            heading VARCHAR(120),
            link_key VARCHAR(64),
            link_key_generated_at TIMESTAMPTZ,
            updated_by INT REFERENCES users(id) ON DELETE SET NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
        );
        INSERT INTO web_enquiry_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
    `;

    // One transaction + advisory lock: concurrent starts (e.g. PM2 cluster) would otherwise race on CREATE TABLE.
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock($1)', [SCHEMA_LOCK_KEY]);
        await client.query(schemaSQL);
        await client.query(userSchemaSQL);
        await client.query(leadSchemaSQL);
        await client.query(clientSchemaSQL);
        await client.query(clientDocumentSQL);
        await client.query(projectSchemaSQL);
        await client.query(financeSchemaSQL);
        await client.query(changeOrderSchemaSQL);
        await client.query(labourSchemaSQL);
        await client.query(subcontractSchemaSQL);
        await client.query(assetSchemaSQL);
        await client.query(projectFinanceSchemaSQL);
        await client.query(webEnquirySQL);
        await client.query(auditSchemaSQL);
        await client.query(procurementSchemaSQL);
        await client.query(estimatesSchemaSQL);
        await client.query(payrollSchemaSQL);
        await client.query(inventorySchemaSQL);
        await client.query(notificationSchemaSQL);
        await client.query(companySchemaSQL);
        await client.query(attendanceSchemaSQL);
        await client.query(permissionSchemaSQL);
        await client.query(searchSchemaSQL);
        await client.query(themeSchemaSQL);
        await client.query(companyBrandingSchemaSQL); // after users, company_settings and theme_settings
        await client.query(companyPermissionSchemaSQL); // after companies
        await client.query(languageSchemaSQL); // after companies
        await seedBuiltinTemplates(client); // idempotent master data: the built-in Setup Library template
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally {
        client.release();
    }
    console.log('Database tables verified / created automatically');
};