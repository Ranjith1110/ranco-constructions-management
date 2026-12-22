// Additive schema for Project Finance: invoices, client receipts, allocations, direct expenses, categories, company profile.
// The cash ledger itself stays project_finance (one row per real receipt/payment); nothing here duplicates it.
export const projectFinanceSchemaSQL = `
    ALTER TABLE project_finance
        ADD COLUMN IF NOT EXISTS reversal_of INT REFERENCES project_finance(id) ON DELETE RESTRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS project_finance_reversal_uidx ON project_finance (reversal_of) WHERE reversal_of IS NOT NULL;

    CREATE SEQUENCE IF NOT EXISTS receipt_seq;

    CREATE TABLE IF NOT EXISTS company_settings (
        id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        legal_name VARCHAR(200), address TEXT, city VARCHAR(100), state VARCHAR(100), postal_code VARCHAR(12),
        gstin VARCHAR(15), phone VARCHAR(30), email VARCHAR(150), website VARCHAR(150),
        payment_instructions TEXT, authorized_signatory VARCHAR(150), invoice_notes TEXT,
        gst_rates NUMERIC(5, 2)[] NOT NULL DEFAULT '{5,12,18,28}',
        updated_by INT REFERENCES users(id) ON DELETE SET NULL, updated_at TIMESTAMPTZ DEFAULT clock_timestamp()
    );
    INSERT INTO company_settings (id) VALUES (1) ON CONFLICT DO NOTHING;

    CREATE TABLE IF NOT EXISTS expense_categories (
        id SERIAL PRIMARY KEY,
        name VARCHAR(80) NOT NULL,
        name_key VARCHAR(80) NOT NULL,
        is_system BOOLEAN NOT NULL DEFAULT false,
        archived_at TIMESTAMPTZ,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS expense_categories_key_uidx ON expense_categories (name_key);
    INSERT INTO expense_categories (name, name_key, is_system)
        SELECT n, lower(n), true FROM unnest(ARRAY['Site Expenses','Transportation','Fuel','Equipment Rental','Maintenance','Material Purchase','Utilities','Administrative Expenses','Other']) AS n
    ON CONFLICT DO NOTHING;

    CREATE TABLE IF NOT EXISTS invoice_counters (fy VARCHAR(4) PRIMARY KEY, last_no INT NOT NULL DEFAULT 0);

    CREATE TABLE IF NOT EXISTS invoices (
        id SERIAL PRIMARY KEY,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        client_id INT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
        phase_id INT REFERENCES project_phases(id) ON DELETE SET NULL,
        invoice_no VARCHAR(30) UNIQUE,
        status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'cancelled')),
        invoice_date DATE NOT NULL DEFAULT CURRENT_DATE,
        due_date DATE,
        description VARCHAR(300) NOT NULL,
        contract_ref VARCHAR(100),
        notes TEXT,
        tax_treatment VARCHAR(20) NOT NULL DEFAULT 'non_gst' CHECK (tax_treatment IN ('non_gst', 'gst', 'exempt', 'zero_rated')),
        gst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (gst_rate >= 0 AND gst_rate <= 100),
        taxable_amount NUMERIC(14, 2) NOT NULL CHECK (taxable_amount >= 0),
        gst_amount NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (gst_amount >= 0),
        gross_amount NUMERIC(14, 2) NOT NULL CHECK (gross_amount > 0),
        tax_split JSONB,
        company_snapshot JSONB, client_snapshot JSONB,
        document_kind VARCHAR(20),
        issued_at TIMESTAMPTZ, issued_by INT REFERENCES users(id) ON DELETE SET NULL,
        cancelled_at TIMESTAMPTZ, cancelled_by INT REFERENCES users(id) ON DELETE SET NULL, cancel_reason TEXT,
        created_by INT REFERENCES users(id) ON DELETE SET NULL, updated_by INT REFERENCES users(id) ON DELETE SET NULL,
        client_request_id VARCHAR(80),
        created_at TIMESTAMPTZ DEFAULT clock_timestamp(), updated_at TIMESTAMPTZ DEFAULT clock_timestamp(),
        CONSTRAINT invoices_total_check CHECK (taxable_amount + gst_amount = gross_amount)
    );
    CREATE INDEX IF NOT EXISTS invoices_project_idx ON invoices (project_id, status);
    CREATE INDEX IF NOT EXISTS invoices_client_idx ON invoices (client_id);
    CREATE UNIQUE INDEX IF NOT EXISTS invoices_request_uidx ON invoices (created_by, client_request_id) WHERE client_request_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS invoice_items (
        id SERIAL PRIMARY KEY,
        invoice_id INT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
        line_no INT NOT NULL,
        description VARCHAR(300) NOT NULL,
        quantity NUMERIC(12, 3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
        unit_rate NUMERIC(14, 2) NOT NULL CHECK (unit_rate >= 0),
        amount NUMERIC(14, 2) NOT NULL CHECK (amount >= 0),
        UNIQUE (invoice_id, line_no)
    );

    CREATE TABLE IF NOT EXISTS client_receipts (
        id SERIAL PRIMARY KEY,
        receipt_no VARCHAR(30) UNIQUE,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        client_id INT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
        phase_id INT REFERENCES project_phases(id) ON DELETE SET NULL,
        description VARCHAR(300),
        payment_type VARCHAR(20) NOT NULL CHECK (payment_type IN ('advance', 'partial', 'full')),
        amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
        tax_treatment VARCHAR(20) NOT NULL DEFAULT 'non_gst',
        gst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
        taxable_amount NUMERIC(14, 2) NOT NULL,
        gst_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
        paid_on DATE NOT NULL, payment_mode VARCHAR(30) NOT NULL, reference VARCHAR(100), notes TEXT,
        settles_contract BOOLEAN NOT NULL DEFAULT false,
        ledger_id INT REFERENCES project_finance(id) ON DELETE RESTRICT,
        recorded_by INT REFERENCES users(id) ON DELETE SET NULL,
        client_request_id VARCHAR(80),
        created_at TIMESTAMPTZ DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS client_receipts_project_idx ON client_receipts (project_id, paid_on, id);
    CREATE UNIQUE INDEX IF NOT EXISTS client_receipts_request_uidx ON client_receipts (recorded_by, client_request_id) WHERE client_request_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS receipt_allocations (
        id SERIAL PRIMARY KEY,
        receipt_id INT NOT NULL REFERENCES client_receipts(id) ON DELETE RESTRICT,
        invoice_id INT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
        amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
        allocated_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS receipt_allocations_invoice_idx ON receipt_allocations (invoice_id);
    CREATE INDEX IF NOT EXISTS receipt_allocations_receipt_idx ON receipt_allocations (receipt_id);

    CREATE TABLE IF NOT EXISTS direct_expenses (
        id SERIAL PRIMARY KEY,
        voucher_no VARCHAR(30),
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        phase_id INT REFERENCES project_phases(id) ON DELETE SET NULL,
        category_id INT REFERENCES expense_categories(id) ON DELETE RESTRICT,
        source VARCHAR(20) NOT NULL CHECK (source IN ('vendor', 'other')),
        vendor_id INT,
        payee VARCHAR(150),
        description VARCHAR(300) NOT NULL,
        payment_type VARCHAR(20) NOT NULL DEFAULT 'full' CHECK (payment_type IN ('advance', 'partial', 'full')),
        tax_treatment VARCHAR(20) NOT NULL DEFAULT 'non_gst',
        gst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
        taxable_amount NUMERIC(14, 2) NOT NULL,
        gst_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
        amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
        paid_on DATE NOT NULL, payment_mode VARCHAR(30) NOT NULL, reference VARCHAR(100), bill_ref VARCHAR(100), notes TEXT,
        ledger_id INT REFERENCES project_finance(id) ON DELETE RESTRICT,
        recorded_by INT REFERENCES users(id) ON DELETE SET NULL,
        client_request_id VARCHAR(80),
        reversed_at TIMESTAMPTZ, reversed_by INT REFERENCES users(id) ON DELETE SET NULL, reversal_reason TEXT, reversal_ledger_id INT REFERENCES project_finance(id) ON DELETE RESTRICT,
        created_at TIMESTAMPTZ DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS direct_expenses_project_idx ON direct_expenses (project_id, paid_on, id);
    CREATE UNIQUE INDEX IF NOT EXISTS direct_expenses_request_uidx ON direct_expenses (recorded_by, client_request_id) WHERE client_request_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS invoice_email_log (
        id SERIAL PRIMARY KEY,
        invoice_id INT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
        recipient VARCHAR(150) NOT NULL,
        outcome VARCHAR(20) NOT NULL CHECK (outcome IN ('accepted', 'failed')),
        error TEXT,
        sent_by INT REFERENCES users(id) ON DELETE SET NULL,
        sent_at TIMESTAMPTZ DEFAULT clock_timestamp()
    );
`;
