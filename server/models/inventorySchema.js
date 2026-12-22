// Inventory: materials, locations (warehouses and one site store per project), stock balances, an append-only movement
// ledger, goods receipts, issues, returns, transfers and adjustments. Everything is additive and idempotent: nothing is
// dropped, truncated or rewritten, and no sample stock is ever created. Quantities are NUMERIC(14,3), unit costs
// NUMERIC(14,4) and values NUMERIC(16,2); all stock arithmetic happens in PostgreSQL NUMERIC, never in floating point.
// Inventory is a quantity-and-valuation ledger. It never writes to project_finance (no cash moves when stock moves).
export const inventorySchemaSQL = `
    CREATE TABLE IF NOT EXISTS units_of_measure (
        code VARCHAR(20) PRIMARY KEY,
        name VARCHAR(60) NOT NULL,
        sort_order INT NOT NULL DEFAULT 0
    );
    INSERT INTO units_of_measure (code, name, sort_order) VALUES
        ('Nos', 'Numbers', 1), ('Bag', 'Bag', 2), ('Kg', 'Kilogram', 3), ('MT', 'Metric tonne', 4), ('Cu.m', 'Cubic metre', 5),
        ('Sq.m', 'Square metre', 6), ('Sq.ft', 'Square foot', 7), ('Metre', 'Metre', 8), ('Litre', 'Litre', 9), ('Roll', 'Roll', 10),
        ('Box', 'Box', 11), ('Lot', 'Lot', 12)
    ON CONFLICT (code) DO NOTHING;

    CREATE TABLE IF NOT EXISTS material_categories (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        name_key VARCHAR(100) NOT NULL UNIQUE,
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    INSERT INTO material_categories (name, name_key) VALUES
        ('Cement and binding materials', 'cement and binding materials'), ('Steel and reinforcement', 'steel and reinforcement'),
        ('Sand and aggregates', 'sand and aggregates'), ('Bricks and blocks', 'bricks and blocks'), ('Electrical materials', 'electrical materials'),
        ('Plumbing materials', 'plumbing materials'), ('Flooring materials', 'flooring materials'), ('Paint and finishing materials', 'paint and finishing materials'),
        ('Waterproofing materials', 'waterproofing materials'), ('Consumables', 'consumables')
    ON CONFLICT (name_key) DO NOTHING;

    CREATE TABLE IF NOT EXISTS materials (
        id SERIAL PRIMARY KEY,
        code VARCHAR(40) NOT NULL UNIQUE,
        name VARCHAR(200) NOT NULL,
        category_id INT REFERENCES material_categories(id) ON DELETE RESTRICT,
        unit VARCHAR(20) NOT NULL REFERENCES units_of_measure(code) ON DELETE RESTRICT,
        description TEXT,
        product_id INT REFERENCES products(id) ON DELETE SET NULL,
        reorder_level NUMERIC(14,3) CHECK (reorder_level IS NULL OR reorder_level >= 0),
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        version INT NOT NULL DEFAULT 1,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS materials_category_idx ON materials (category_id);
    CREATE INDEX IF NOT EXISTS materials_product_idx ON materials (product_id) WHERE product_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS inventory_locations (
        id SERIAL PRIMARY KEY,
        kind VARCHAR(20) NOT NULL CHECK (kind IN ('warehouse', 'site_store')),
        code VARCHAR(40) NOT NULL UNIQUE,
        name VARCHAR(200) NOT NULL,
        address TEXT,
        project_id INT REFERENCES projects(id) ON DELETE RESTRICT,
        responsible_user_id INT REFERENCES users(id) ON DELETE SET NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        notes TEXT,
        version INT NOT NULL DEFAULT 1,
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT inventory_location_kind_check CHECK ((kind = 'site_store' AND project_id IS NOT NULL) OR (kind = 'warehouse' AND project_id IS NULL))
    );
    -- At most one default site store per project: concurrent creators race on this index and the loser simply reads the winner's row.
    CREATE UNIQUE INDEX IF NOT EXISTS inventory_site_store_project_uidx ON inventory_locations (project_id) WHERE kind = 'site_store';

    -- One balance row per material and location. reserved is stock promised to a pending request; value is the running
    -- weighted-average value of on_hand (average cost = value / on_hand). cost_review marks stock received with an unknown cost.
    CREATE TABLE IF NOT EXISTS stock_levels (
        material_id INT NOT NULL REFERENCES materials(id) ON DELETE RESTRICT,
        location_id INT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
        on_hand NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
        reserved NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (reserved >= 0),
        stock_value NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK (stock_value >= 0),
        cost_review BOOLEAN NOT NULL DEFAULT FALSE,
        last_movement_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        PRIMARY KEY (material_id, location_id),
        CONSTRAINT stock_reserved_within_on_hand CHECK (reserved <= on_hand),
        CONSTRAINT stock_zero_has_no_value CHECK (on_hand > 0 OR stock_value = 0)
    );
    CREATE INDEX IF NOT EXISTS stock_levels_location_idx ON stock_levels (location_id);

    -- Goods receipt notes (GRN). Receiving moves no cash and does not mean the vendor has been paid.
    CREATE TABLE IF NOT EXISTS goods_receipts (
        id SERIAL PRIMARY KEY,
        grn_no VARCHAR(30) NOT NULL UNIQUE,
        location_id INT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
        receipt_date DATE NOT NULL,
        vendor_id INT REFERENCES vendors(id) ON DELETE RESTRICT,
        purchase_order_id INT REFERENCES purchase_orders(id) ON DELETE RESTRICT,
        source VARCHAR(20) NOT NULL CHECK (source IN ('purchase_order', 'direct', 'opening_stock')),
        delivery_ref VARCHAR(100),
        invoice_ref VARCHAR(100),
        notes TEXT,
        total_value NUMERIC(16,2) NOT NULL DEFAULT 0,
        received_by INT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        client_request_id VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS goods_receipts_request_uidx ON goods_receipts (received_by, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS goods_receipts_po_idx ON goods_receipts (purchase_order_id);
    CREATE INDEX IF NOT EXISTS goods_receipts_date_idx ON goods_receipts (receipt_date DESC, id DESC);
    CREATE TABLE IF NOT EXISTS goods_receipt_items (
        id SERIAL PRIMARY KEY,
        receipt_id INT NOT NULL REFERENCES goods_receipts(id) ON DELETE RESTRICT,
        line_no INT NOT NULL,
        material_id INT NOT NULL REFERENCES materials(id) ON DELETE RESTRICT,
        po_item_id INT REFERENCES purchase_order_items(id) ON DELETE RESTRICT,
        qty_received NUMERIC(14,3) NOT NULL CHECK (qty_received > 0),
        qty_accepted NUMERIC(14,3) NOT NULL CHECK (qty_accepted >= 0),
        qty_rejected NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (qty_rejected >= 0),
        unit_cost NUMERIC(14,4),
        line_value NUMERIC(16,2) NOT NULL DEFAULT 0,
        cost_unknown BOOLEAN NOT NULL DEFAULT FALSE,
        notes TEXT,
        UNIQUE (receipt_id, line_no),
        CONSTRAINT grn_item_qty_check CHECK (qty_accepted + qty_rejected = qty_received)
    );
    CREATE INDEX IF NOT EXISTS grn_items_po_item_idx ON goods_receipt_items (po_item_id) WHERE po_item_id IS NOT NULL;

    -- Issues consume material for a project. A pending issue reserves stock; posting deducts it at the weighted-average cost of that moment.
    CREATE TABLE IF NOT EXISTS inventory_issues (
        id SERIAL PRIMARY KEY,
        issue_no VARCHAR(30) NOT NULL UNIQUE,
        location_id INT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
        project_id INT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        phase_id INT REFERENCES project_phases(id) ON DELETE RESTRICT,
        boq_scope_id INT REFERENCES boq_scopes(id) ON DELETE SET NULL,
        issue_date DATE NOT NULL,
        status VARCHAR(20) NOT NULL CHECK (status IN ('pending_approval', 'posted', 'rejected', 'withdrawn', 'returned')),
        notes TEXT,
        requested_by INT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        decided_by INT REFERENCES users(id) ON DELETE RESTRICT,
        decided_at TIMESTAMPTZ,
        decision_notes TEXT,
        self_approved BOOLEAN NOT NULL DEFAULT FALSE,
        total_value NUMERIC(16,2) NOT NULL DEFAULT 0,
        posted_at TIMESTAMPTZ,
        client_request_id VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inventory_issues_request_uidx ON inventory_issues (requested_by, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS inventory_issues_project_idx ON inventory_issues (project_id, status);
    CREATE INDEX IF NOT EXISTS inventory_issues_date_idx ON inventory_issues (issue_date DESC, id DESC);
    CREATE TABLE IF NOT EXISTS inventory_issue_items (
        id SERIAL PRIMARY KEY,
        issue_id INT NOT NULL REFERENCES inventory_issues(id) ON DELETE RESTRICT,
        line_no INT NOT NULL,
        material_id INT NOT NULL REFERENCES materials(id) ON DELETE RESTRICT,
        qty NUMERIC(14,3) NOT NULL CHECK (qty > 0),
        returned_qty NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
        unit_cost NUMERIC(14,4),
        value NUMERIC(16,2),
        returned_value NUMERIC(16,2) NOT NULL DEFAULT 0,
        cost_review BOOLEAN NOT NULL DEFAULT FALSE,
        UNIQUE (issue_id, line_no),
        CONSTRAINT issue_return_within_qty CHECK (returned_qty <= qty)
    );

    CREATE TABLE IF NOT EXISTS inventory_returns (
        id SERIAL PRIMARY KEY,
        return_no VARCHAR(30) NOT NULL UNIQUE,
        issue_id INT NOT NULL REFERENCES inventory_issues(id) ON DELETE RESTRICT,
        location_id INT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
        return_date DATE NOT NULL,
        reason VARCHAR(300) NOT NULL,
        notes TEXT,
        total_value NUMERIC(16,2) NOT NULL DEFAULT 0,
        returned_by INT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        client_request_id VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inventory_returns_request_uidx ON inventory_returns (returned_by, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS inventory_return_items (
        id SERIAL PRIMARY KEY,
        return_id INT NOT NULL REFERENCES inventory_returns(id) ON DELETE RESTRICT,
        issue_item_id INT NOT NULL REFERENCES inventory_issue_items(id) ON DELETE RESTRICT,
        material_id INT NOT NULL REFERENCES materials(id) ON DELETE RESTRICT,
        qty NUMERIC(14,3) NOT NULL CHECK (qty > 0),
        unit_cost NUMERIC(14,4),
        value NUMERIC(16,2) NOT NULL
    );

    -- Transfers relocate stock. Dispatch moves it from the source into transit, receipt moves it into the destination.
    CREATE TABLE IF NOT EXISTS inventory_transfers (
        id SERIAL PRIMARY KEY,
        transfer_no VARCHAR(30) NOT NULL UNIQUE,
        from_location_id INT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
        to_location_id INT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
        direction VARCHAR(30) NOT NULL CHECK (direction IN ('warehouse_to_site', 'site_to_warehouse', 'site_to_site', 'warehouse_to_warehouse')),
        status VARCHAR(20) NOT NULL CHECK (status IN ('awaiting_approval', 'approved', 'in_transit', 'received', 'rejected', 'withdrawn', 'declined', 'returned')),
        transfer_date DATE NOT NULL,
        reference VARCHAR(100),
        notes TEXT,
        requested_by INT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        decided_by INT REFERENCES users(id) ON DELETE RESTRICT,
        decided_at TIMESTAMPTZ,
        decision_notes TEXT,
        self_approved BOOLEAN NOT NULL DEFAULT FALSE,
        dispatched_by INT REFERENCES users(id) ON DELETE RESTRICT,
        dispatched_at TIMESTAMPTZ,
        received_by INT REFERENCES users(id) ON DELETE RESTRICT,
        received_at TIMESTAMPTZ,
        declined_by INT REFERENCES users(id) ON DELETE RESTRICT,
        declined_at TIMESTAMPTZ,
        decline_reason TEXT,
        returned_by INT REFERENCES users(id) ON DELETE RESTRICT,
        returned_at TIMESTAMPTZ,
        client_request_id VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT transfer_locations_differ CHECK (from_location_id <> to_location_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inventory_transfers_request_uidx ON inventory_transfers (requested_by, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS inventory_transfers_status_idx ON inventory_transfers (status);
    CREATE TABLE IF NOT EXISTS inventory_transfer_items (
        id SERIAL PRIMARY KEY,
        transfer_id INT NOT NULL REFERENCES inventory_transfers(id) ON DELETE RESTRICT,
        line_no INT NOT NULL,
        material_id INT NOT NULL REFERENCES materials(id) ON DELETE RESTRICT,
        qty NUMERIC(14,3) NOT NULL CHECK (qty > 0),
        unit_cost NUMERIC(14,4),
        value NUMERIC(16,2),
        cost_review BOOLEAN NOT NULL DEFAULT FALSE,
        UNIQUE (transfer_id, line_no)
    );

    CREATE TABLE IF NOT EXISTS inventory_adjustments (
        id SERIAL PRIMARY KEY,
        adjustment_no VARCHAR(30) NOT NULL UNIQUE,
        location_id INT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
        material_id INT NOT NULL REFERENCES materials(id) ON DELETE RESTRICT,
        adjustment_date DATE NOT NULL,
        direction VARCHAR(10) NOT NULL CHECK (direction IN ('increase', 'decrease')),
        system_qty NUMERIC(14,3) NOT NULL,
        counted_qty NUMERIC(14,3),
        qty NUMERIC(14,3) NOT NULL CHECK (qty > 0),
        unit_cost NUMERIC(14,4),
        value NUMERIC(16,2) NOT NULL DEFAULT 0,
        reason VARCHAR(40) NOT NULL,
        reference VARCHAR(100),
        notes TEXT,
        adjusted_by INT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        client_request_id VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inventory_adjustments_request_uidx ON inventory_adjustments (adjusted_by, client_request_id) WHERE client_request_id IS NOT NULL;

    -- Append-only movement ledger. A location of NULL on one side means "in transit" (outside any location).
    CREATE TABLE IF NOT EXISTS stock_movements (
        id BIGSERIAL PRIMARY KEY,
        movement_type VARCHAR(20) NOT NULL CHECK (movement_type IN ('receipt', 'issue', 'issue_return', 'transfer_out', 'transfer_in', 'transfer_return', 'adjust_in', 'adjust_out')),
        txn_ref VARCHAR(30) NOT NULL,
        material_id INT NOT NULL REFERENCES materials(id) ON DELETE RESTRICT,
        from_location_id INT REFERENCES inventory_locations(id) ON DELETE RESTRICT,
        to_location_id INT REFERENCES inventory_locations(id) ON DELETE RESTRICT,
        project_id INT REFERENCES projects(id) ON DELETE RESTRICT,
        phase_id INT REFERENCES project_phases(id) ON DELETE RESTRICT,
        boq_scope_id INT REFERENCES boq_scopes(id) ON DELETE SET NULL,
        qty NUMERIC(14,3) NOT NULL CHECK (qty > 0),
        unit_cost NUMERIC(14,4),
        value NUMERIC(16,2) NOT NULL,
        cost_review BOOLEAN NOT NULL DEFAULT FALSE,
        receipt_id INT REFERENCES goods_receipts(id) ON DELETE RESTRICT,
        issue_id INT REFERENCES inventory_issues(id) ON DELETE RESTRICT,
        return_id INT REFERENCES inventory_returns(id) ON DELETE RESTRICT,
        transfer_id INT REFERENCES inventory_transfers(id) ON DELETE RESTRICT,
        adjustment_id INT REFERENCES inventory_adjustments(id) ON DELETE RESTRICT,
        reversal_of BIGINT REFERENCES stock_movements(id) ON DELETE RESTRICT,
        actor_id INT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS stock_movements_material_idx ON stock_movements (material_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS stock_movements_project_idx ON stock_movements (project_id) WHERE project_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS stock_movements_txn_idx ON stock_movements (txn_ref);
    CREATE OR REPLACE FUNCTION stock_movement_immutable() RETURNS trigger AS $$
    BEGIN
        RAISE EXCEPTION 'stock movements are append-only' USING ERRCODE = '55000';
    END $$ LANGUAGE plpgsql;
    DROP TRIGGER IF EXISTS stock_movements_no_change ON stock_movements;
    CREATE TRIGGER stock_movements_no_change BEFORE UPDATE OR DELETE ON stock_movements FOR EACH ROW EXECUTE FUNCTION stock_movement_immutable();

    -- Workflow history of issues and transfers (the movements above are the stock history; this is the approval history).
    CREATE TABLE IF NOT EXISTS inventory_request_events (
        id BIGSERIAL PRIMARY KEY,
        request_type VARCHAR(10) NOT NULL CHECK (request_type IN ('issue', 'transfer')),
        request_id INT NOT NULL,
        from_status VARCHAR(20),
        to_status VARCHAR(20) NOT NULL,
        actor_id INT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS inventory_request_events_idx ON inventory_request_events (request_type, request_id, id);
`;
