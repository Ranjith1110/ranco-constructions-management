// Vendors & Quotes: extends the EXISTING vendors table (no second vendor master) and adds the product catalog, quotations,
// purchase orders, vendor payments and bid packages. Everything is additive and idempotent; nothing is dropped or truncated.
// Money is NUMERIC(14,2); document numbers come from document_sequences (one atomic counter per kind and year).
export const procurementSchemaSQL = `
    CREATE TABLE IF NOT EXISTS document_sequences (
        kind VARCHAR(20) NOT NULL,
        year INT NOT NULL,
        last_value INT NOT NULL DEFAULT 0,
        PRIMARY KEY (kind, year)
    );

    ALTER TABLE vendors ADD COLUMN IF NOT EXISTS vendor_type VARCHAR(20) NOT NULL DEFAULT 'subcontractor';
    ALTER TABLE vendors ADD COLUMN IF NOT EXISTS tax_id VARCHAR(30);
    ALTER TABLE vendors ADD COLUMN IF NOT EXISTS notes TEXT;
    ALTER TABLE vendors ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ;
    ALTER TABLE vendors ADD COLUMN IF NOT EXISTS status_reason TEXT;
    DO $$
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vendors_type_check') THEN
            ALTER TABLE vendors ADD CONSTRAINT vendors_type_check CHECK (vendor_type IN ('supplier', 'subcontractor', 'consultant'));
        END IF;
        -- The status list gains 'blacklisted'. The constraint is replaced once; existing rows ('active', 'inactive') stay valid.
        IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vendors_status_check' AND pg_get_constraintdef(oid) NOT LIKE '%blacklisted%') THEN
            ALTER TABLE vendors DROP CONSTRAINT vendors_status_check;
            ALTER TABLE vendors ADD CONSTRAINT vendors_status_check CHECK (status IN ('active', 'inactive', 'blacklisted'));
        END IF;
    END $$;

    CREATE TABLE IF NOT EXISTS products (
        id SERIAL PRIMARY KEY,
        name VARCHAR(200) NOT NULL,
        name_key VARCHAR(200) NOT NULL UNIQUE,
        unit VARCHAR(30) NOT NULL,
        category VARCHAR(100),
        default_price NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (default_price >= 0),
        description TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        version INT NOT NULL DEFAULT 1,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE IF NOT EXISTS bid_packages (
        id SERIAL PRIMARY KEY,
        bid_no VARCHAR(30) NOT NULL UNIQUE,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        title VARCHAR(200) NOT NULL,
        scope TEXT,
        items JSONB NOT NULL DEFAULT '[]'::jsonb,
        deadline DATE,
        status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'awarded', 'cancelled')),
        awarded_quotation_id INT,
        awarded_by INT REFERENCES users(id) ON DELETE SET NULL,
        awarded_at TIMESTAMPTZ,
        award_note TEXT,
        version INT NOT NULL DEFAULT 1,
        client_request_id VARCHAR(64),
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS bid_packages_request_uidx ON bid_packages (project_id, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS bid_package_vendors (
        bid_package_id INT NOT NULL REFERENCES bid_packages(id) ON DELETE CASCADE,
        vendor_id INT NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
        PRIMARY KEY (bid_package_id, vendor_id)
    );

    CREATE TABLE IF NOT EXISTS quotations (
        id SERIAL PRIMARY KEY,
        quote_no VARCHAR(30) NOT NULL UNIQUE,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        vendor_id INT NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
        bid_package_id INT REFERENCES bid_packages(id) ON DELETE RESTRICT,
        reference_no VARCHAR(80),
        quote_date DATE NOT NULL,
        valid_until DATE,
        phase_id INT,
        cost_code VARCHAR(80),
        status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'under_review', 'approved', 'rejected', 'converted', 'cancelled')),
        subtotal NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
        discount_total NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
        tax_total NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
        grand_total NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (grand_total >= 0),
        delivery_terms TEXT,
        payment_terms TEXT,
        notes TEXT,
        review_note TEXT,
        reviewed_by INT REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at TIMESTAMPTZ,
        version INT NOT NULL DEFAULT 1,
        client_request_id VARCHAR(64),
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT quotations_total_check CHECK (grand_total = subtotal - discount_total + tax_total)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS quotations_request_uidx ON quotations (project_id, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS quotations_project_idx ON quotations (project_id, status);
    CREATE INDEX IF NOT EXISTS quotations_vendor_idx ON quotations (vendor_id);
    CREATE INDEX IF NOT EXISTS quotations_bid_idx ON quotations (bid_package_id);
    CREATE TABLE IF NOT EXISTS quotation_items (
        id SERIAL PRIMARY KEY,
        quotation_id INT NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
        line_no INT NOT NULL,
        product_id INT REFERENCES products(id) ON DELETE SET NULL,
        description VARCHAR(500) NOT NULL,
        unit VARCHAR(30) NOT NULL,
        quantity NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
        unit_price NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
        discount_pct NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 100),
        tax_rate NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate <= 100),
        line_gross NUMERIC(14,2) NOT NULL CHECK (line_gross >= 0),
        line_discount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (line_discount >= 0),
        line_tax NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (line_tax >= 0),
        line_total NUMERIC(14,2) NOT NULL CHECK (line_total >= 0),
        UNIQUE (quotation_id, line_no)
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
        id SERIAL PRIMARY KEY,
        po_no VARCHAR(30) UNIQUE,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        vendor_id INT NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
        quotation_id INT REFERENCES quotations(id) ON DELETE RESTRICT,
        status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'cancelled')),
        issue_date DATE,
        subtotal NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
        discount_total NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
        tax_total NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
        grand_total NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (grand_total >= 0),
        payment_terms TEXT,
        delivery_terms TEXT,
        notes TEXT,
        company_snapshot JSONB,
        vendor_snapshot JSONB,
        issued_by INT REFERENCES users(id) ON DELETE SET NULL,
        issued_at TIMESTAMPTZ,
        cancelled_by INT REFERENCES users(id) ON DELETE SET NULL,
        cancelled_at TIMESTAMPTZ,
        cancel_reason TEXT,
        version INT NOT NULL DEFAULT 1,
        client_request_id VARCHAR(64),
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT po_total_check CHECK (grand_total = subtotal - discount_total + tax_total)
    );
    -- One quotation can create at most one purchase order (a cancelled PO keeps the link; the quotation stays converted).
    CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_quotation_uidx ON purchase_orders (quotation_id) WHERE quotation_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_request_uidx ON purchase_orders (project_id, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS purchase_orders_project_idx ON purchase_orders (project_id, status);
    CREATE INDEX IF NOT EXISTS purchase_orders_vendor_idx ON purchase_orders (vendor_id);
    CREATE TABLE IF NOT EXISTS purchase_order_items (
        id SERIAL PRIMARY KEY,
        purchase_order_id INT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
        line_no INT NOT NULL,
        product_id INT REFERENCES products(id) ON DELETE SET NULL,
        description VARCHAR(500) NOT NULL,
        unit VARCHAR(30) NOT NULL,
        quantity NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
        unit_price NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
        discount_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
        tax_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
        line_gross NUMERIC(14,2) NOT NULL,
        line_discount NUMERIC(14,2) NOT NULL DEFAULT 0,
        line_tax NUMERIC(14,2) NOT NULL DEFAULT 0,
        line_total NUMERIC(14,2) NOT NULL,
        UNIQUE (purchase_order_id, line_no)
    );
    CREATE TABLE IF NOT EXISTS purchase_order_payments (
        id SERIAL PRIMARY KEY,
        purchase_order_id INT NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        payment_type VARCHAR(20) NOT NULL CHECK (payment_type IN ('advance', 'partial', 'full')),
        amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
        paid_on DATE NOT NULL,
        payment_mode VARCHAR(30) NOT NULL,
        reference VARCHAR(100),
        notes TEXT,
        voucher_no VARCHAR(30),
        recorded_by INT REFERENCES users(id) ON DELETE SET NULL,
        client_request_id VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS po_payments_request_uidx ON purchase_order_payments (purchase_order_id, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS po_payments_po_idx ON purchase_order_payments (purchase_order_id);
    -- Payment rows are financial history: they can be added but never changed or removed. The only permitted update stamps the
    -- ledger voucher number once, right after the ledger entry is posted in the same transaction.
    CREATE OR REPLACE FUNCTION po_payment_immutable() RETURNS trigger AS $$
    BEGIN
        IF TG_OP = 'UPDATE' AND OLD.voucher_no IS NULL AND NEW.voucher_no IS NOT NULL AND NEW.amount = OLD.amount
           AND NEW.purchase_order_id = OLD.purchase_order_id AND NEW.paid_on = OLD.paid_on THEN
            RETURN NEW;
        END IF;
        RAISE EXCEPTION 'purchase order payments are append-only' USING ERRCODE = '55000';
    END $$ LANGUAGE plpgsql;
    DROP TRIGGER IF EXISTS po_payments_no_change ON purchase_order_payments;
    CREATE TRIGGER po_payments_no_change BEFORE UPDATE OR DELETE ON purchase_order_payments FOR EACH ROW EXECUTE FUNCTION po_payment_immutable();
`;
