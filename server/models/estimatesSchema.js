// Additive, idempotent schema for Estimates and BOQ. Nothing is dropped or truncated; every statement is safe to run on each start.
//   estimates            one commercial offer per row; status machine below; project_id links the project created from / linked to it
//   boq_groups/scopes/items   Group -> Scope of Work -> Items hierarchy (all optional per estimate: no forced groups or phases)
//   boq_revisions        controlled changes to a FROZEN baseline; baseline_* columns on items keep the approved values forever
//   boq_templates        reusable snapshots (JSONB tree); using one COPIES it into the estimate
//   payment_schedule_items  milestones of the offer (a plan, never an income record)
export const estimatesSchemaSQL = `
    CREATE TABLE IF NOT EXISTS estimate_categories (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        name_key VARCHAR(100) NOT NULL,
        status VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS estimate_categories_key_uidx ON estimate_categories (name_key);

    CREATE TABLE IF NOT EXISTS estimates (
        id SERIAL PRIMARY KEY,
        estimate_no VARCHAR(20) NOT NULL UNIQUE,
        client_id INT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
        lead_id INT REFERENCES leads(id) ON DELETE SET NULL,
        project_id INT REFERENCES projects(id) ON DELETE RESTRICT,
        project_name VARCHAR(200) NOT NULL,
        category_id INT REFERENCES estimate_categories(id) ON DELETE RESTRICT,
        estimate_date DATE NOT NULL DEFAULT CURRENT_DATE,
        phase_label VARCHAR(120),
        notes TEXT,
        terms TEXT,
        status VARCHAR(24) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'sent_to_client', 'approved', 'revision_requested', 'rejected', 'converted', 'cancelled')),
        version INT NOT NULL DEFAULT 1,
        approved_by INT REFERENCES users(id) ON DELETE SET NULL,
        approved_at TIMESTAMPTZ,
        converted_by INT REFERENCES users(id) ON DELETE SET NULL,
        converted_at TIMESTAMPTZ,
        frozen_at TIMESTAMPTZ,
        baseline_quoted NUMERIC(14, 2),
        baseline_tax NUMERIC(14, 2),
        baseline_cost NUMERIC(14, 2),
        archived_at TIMESTAMPTZ,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        client_request_id VARCHAR(80),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS estimates_project_uidx ON estimates (project_id) WHERE project_id IS NOT NULL AND status <> 'cancelled';
    CREATE UNIQUE INDEX IF NOT EXISTS estimates_request_uidx ON estimates (created_by, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS estimates_client_idx ON estimates (client_id);
    CREATE INDEX IF NOT EXISTS estimates_status_idx ON estimates (status, estimate_date DESC);

    CREATE TABLE IF NOT EXISTS estimate_history (
        id SERIAL PRIMARY KEY,
        estimate_id INT NOT NULL REFERENCES estimates(id) ON DELETE CASCADE,
        from_status VARCHAR(24),
        to_status VARCHAR(24) NOT NULL,
        note TEXT,
        actor_id INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS estimate_history_idx ON estimate_history (estimate_id, id);

    CREATE TABLE IF NOT EXISTS estimate_attachments (
        id SERIAL PRIMARY KEY,
        estimate_id INT NOT NULL REFERENCES estimates(id) ON DELETE CASCADE,
        file_name VARCHAR(255) NOT NULL,
        storage_key VARCHAR(255) NOT NULL,
        mime VARCHAR(100) NOT NULL,
        size_bytes INT NOT NULL,
        uploaded_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS estimate_attachments_idx ON estimate_attachments (estimate_id);

    CREATE TABLE IF NOT EXISTS boq_groups (
        id SERIAL PRIMARY KEY,
        estimate_id INT NOT NULL REFERENCES estimates(id) ON DELETE CASCADE,
        name VARCHAR(150) NOT NULL,
        position INT NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS boq_groups_idx ON boq_groups (estimate_id, position, id);

    CREATE TABLE IF NOT EXISTS boq_scopes (
        id SERIAL PRIMARY KEY,
        estimate_id INT NOT NULL REFERENCES estimates(id) ON DELETE CASCADE,
        group_id INT NOT NULL REFERENCES boq_groups(id) ON DELETE CASCADE,
        title VARCHAR(200) NOT NULL,
        description TEXT,
        specifications TEXT,
        inclusions TEXT,
        exclusions TEXT,
        assumptions TEXT,
        notes TEXT,
        phase_id INT REFERENCES project_phases(id) ON DELETE SET NULL,
        position INT NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS boq_scopes_idx ON boq_scopes (estimate_id, group_id, position, id);

    CREATE TABLE IF NOT EXISTS boq_items (
        id SERIAL PRIMARY KEY,
        estimate_id INT NOT NULL REFERENCES estimates(id) ON DELETE CASCADE,
        scope_id INT NOT NULL REFERENCES boq_scopes(id) ON DELETE CASCADE,
        item_code VARCHAR(40),
        description VARCHAR(500) NOT NULL,
        specification TEXT,
        unit VARCHAR(30) NOT NULL,
        quantity NUMERIC(14, 3) NOT NULL CHECK (quantity >= 0),
        selling_rate NUMERIC(14, 2) NOT NULL CHECK (selling_rate >= 0),
        cost_rate NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (cost_rate >= 0),
        tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate <= 100),
        position INT NOT NULL DEFAULT 0,
        baseline_quantity NUMERIC(14, 3),
        baseline_selling_rate NUMERIC(14, 2),
        baseline_cost_rate NUMERIC(14, 2),
        revision_count INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS boq_items_idx ON boq_items (estimate_id, scope_id, position, id);

    CREATE TABLE IF NOT EXISTS boq_revisions (
        id SERIAL PRIMARY KEY,
        estimate_id INT NOT NULL REFERENCES estimates(id) ON DELETE CASCADE,
        rev_no INT NOT NULL,
        item_id INT NOT NULL REFERENCES boq_items(id) ON DELETE RESTRICT,
        item_label VARCHAR(500) NOT NULL,
        prev_quantity NUMERIC(14, 3) NOT NULL, prev_selling_rate NUMERIC(14, 2) NOT NULL, prev_cost_rate NUMERIC(14, 2) NOT NULL,
        new_quantity NUMERIC(14, 3) NOT NULL, new_selling_rate NUMERIC(14, 2) NOT NULL, new_cost_rate NUMERIC(14, 2) NOT NULL,
        reason TEXT NOT NULL,
        quantity_impact NUMERIC(14, 3) NOT NULL,
        cost_impact NUMERIC(14, 2) NOT NULL,
        commercial_impact NUMERIC(14, 2) NOT NULL,
        status VARCHAR(10) NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected')),
        change_order_id INT REFERENCES change_orders(id) ON DELETE SET NULL,
        proposed_by INT REFERENCES users(id) ON DELETE SET NULL,
        decided_by INT REFERENCES users(id) ON DELETE SET NULL,
        decided_at TIMESTAMPTZ,
        decision_note TEXT,
        client_request_id VARCHAR(80),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS boq_revisions_no_uidx ON boq_revisions (estimate_id, rev_no);
    CREATE UNIQUE INDEX IF NOT EXISTS boq_revisions_request_uidx ON boq_revisions (estimate_id, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS boq_revisions_pending_uidx ON boq_revisions (item_id) WHERE status = 'proposed';

    CREATE TABLE IF NOT EXISTS boq_templates (
        id SERIAL PRIMARY KEY,
        name VARCHAR(150) NOT NULL,
        name_key VARCHAR(150) NOT NULL,
        description TEXT,
        data JSONB NOT NULL DEFAULT '{"groups": []}'::jsonb,
        status VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
        version INT NOT NULL DEFAULT 1,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS boq_templates_key_uidx ON boq_templates (name_key);
    -- Setup Library: built-in templates are protected master data identified by a stable key.
    ALTER TABLE boq_templates ADD COLUMN IF NOT EXISTS template_key VARCHAR(80);
    ALTER TABLE boq_templates ADD COLUMN IF NOT EXISTS is_builtin BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE boq_templates ADD COLUMN IF NOT EXISTS category VARCHAR(100);
    CREATE UNIQUE INDEX IF NOT EXISTS boq_templates_tkey_uidx ON boq_templates (template_key) WHERE template_key IS NOT NULL;
    -- Pricing state per item: a flag is true until the user enters that figure (so a confirmed 0 is different from "not priced yet").
    ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS needs_quantity BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS needs_selling BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS needs_cost BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS work_type VARCHAR(20) CHECK (work_type IS NULL OR work_type IN ('supply', 'install', 'supply_install', 'service'));
    ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS covers_codes VARCHAR(500);
    -- Traceability: where an estimate's BOQ was copied from (a snapshot; there is no live link).
    ALTER TABLE estimates ADD COLUMN IF NOT EXISTS source_template_id INT REFERENCES boq_templates(id) ON DELETE SET NULL;
    ALTER TABLE estimates ADD COLUMN IF NOT EXISTS source_template_name VARCHAR(150);
    ALTER TABLE estimates ADD COLUMN IF NOT EXISTS source_template_version INT;

    CREATE TABLE IF NOT EXISTS payment_schedule_items (
        id SERIAL PRIMARY KEY,
        estimate_id INT NOT NULL REFERENCES estimates(id) ON DELETE CASCADE,
        position INT NOT NULL DEFAULT 0,
        title VARCHAR(200) NOT NULL,
        kind VARCHAR(10) NOT NULL CHECK (kind IN ('percent', 'fixed')),
        percent NUMERIC(6, 3) CHECK (percent IS NULL OR (percent > 0 AND percent <= 100)),
        amount NUMERIC(14, 2) NOT NULL CHECK (amount >= 0),
        phase_label VARCHAR(120),
        due_date DATE,
        due_condition VARCHAR(300),
        notes TEXT
    );
    CREATE INDEX IF NOT EXISTS payment_schedule_idx ON payment_schedule_items (estimate_id, position, id);
`;
