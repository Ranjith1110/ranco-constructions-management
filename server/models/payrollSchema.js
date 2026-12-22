// Additive schema for company payroll. Staff salary cash is a company cost (no project), so it lives in its own append-only
// payment tables; the company ledger reads them next to project_finance (a view of sources, never a copy).
// Nothing here reads labour attendance: construction-labour wages and staff salaries are separate things.
export const payrollSchemaSQL = `
    CREATE TABLE IF NOT EXISTS staff_salary_profiles (
        user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
        monthly_salary NUMERIC(14, 2) NOT NULL CHECK (monthly_salary > 0),
        effective_from DATE NOT NULL,
        updated_by INT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE IF NOT EXISTS payroll_runs (
        id SERIAL PRIMARY KEY,
        pay_month DATE NOT NULL CHECK (EXTRACT(DAY FROM pay_month) = 1),
        status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'calculated', 'reviewed', 'processed', 'partially_paid', 'paid', 'cancelled')),
        notes VARCHAR(500),
        calculated_at TIMESTAMPTZ, calculated_by INT REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at TIMESTAMPTZ, reviewed_by INT REFERENCES users(id) ON DELETE SET NULL,
        processed_at TIMESTAMPTZ, processed_by INT REFERENCES users(id) ON DELETE SET NULL,
        cancelled_at TIMESTAMPTZ, cancelled_by INT REFERENCES users(id) ON DELETE SET NULL, cancel_reason VARCHAR(500),
        client_request_id VARCHAR(64),
        created_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    -- At most one non-cancelled run per pay month (company policy to be confirmed by the owner; see the implementation report).
    CREATE UNIQUE INDEX IF NOT EXISTS payroll_runs_month_uidx ON payroll_runs (pay_month) WHERE status <> 'cancelled';
    CREATE UNIQUE INDEX IF NOT EXISTS payroll_runs_request_uidx ON payroll_runs (created_by, client_request_id) WHERE client_request_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS payroll_lines (
        id SERIAL PRIMARY KEY,
        run_id INT NOT NULL REFERENCES payroll_runs(id) ON DELETE RESTRICT,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        base_salary NUMERIC(14, 2) NOT NULL CHECK (base_salary >= 0),
        manual_deduction NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (manual_deduction >= 0),
        deduction_reason VARCHAR(300),
        advance_recovery NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (advance_recovery >= 0),
        net_salary NUMERIC(14, 2) NOT NULL CHECK (net_salary >= 0),
        paid_amount NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
        snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        UNIQUE (run_id, user_id),
        CONSTRAINT payroll_lines_net_check CHECK (net_salary = base_salary - manual_deduction - advance_recovery),
        CONSTRAINT payroll_lines_paid_check CHECK (paid_amount <= net_salary)
    );

    CREATE TABLE IF NOT EXISTS payroll_payments (
        id SERIAL PRIMARY KEY,
        line_id INT NOT NULL REFERENCES payroll_lines(id) ON DELETE RESTRICT,
        run_id INT NOT NULL REFERENCES payroll_runs(id) ON DELETE RESTRICT,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
        paid_on DATE NOT NULL,
        payment_mode VARCHAR(30) NOT NULL,
        reference VARCHAR(100),
        notes VARCHAR(500),
        voucher_no VARCHAR(30) NOT NULL DEFAULT ('VCH-' || lpad(nextval('finance_voucher_seq')::text, 6, '0')),
        recorded_by INT REFERENCES users(id) ON DELETE SET NULL,
        client_request_id VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS payroll_payments_request_uidx ON payroll_payments (line_id, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS payroll_payments_voucher_uidx ON payroll_payments (voucher_no);
    CREATE INDEX IF NOT EXISTS payroll_payments_date_idx ON payroll_payments (paid_on);

    CREATE TABLE IF NOT EXISTS staff_advances (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
        advance_date DATE NOT NULL,
        payment_mode VARCHAR(30) NOT NULL,
        reference VARCHAR(100),
        notes VARCHAR(500),
        voucher_no VARCHAR(30) NOT NULL DEFAULT ('VCH-' || lpad(nextval('finance_voucher_seq')::text, 6, '0')),
        recorded_by INT REFERENCES users(id) ON DELETE SET NULL,
        client_request_id VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS staff_advances_request_uidx ON staff_advances (recorded_by, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS staff_advances_voucher_uidx ON staff_advances (voucher_no);
    CREATE INDEX IF NOT EXISTS staff_advances_user_idx ON staff_advances (user_id, advance_date);

    -- Recovery of an advance from a processed payroll line. An internal balance adjustment: it moves no cash.
    CREATE TABLE IF NOT EXISTS staff_advance_recoveries (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        line_id INT NOT NULL UNIQUE REFERENCES payroll_lines(id) ON DELETE RESTRICT,
        amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
`;
