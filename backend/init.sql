-- FinTrack Ledger Schema (PostgreSQL)

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Users table (for authentication and audit)
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    username VARCHAR(50) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL, -- bcrypt
    email VARCHAR(100),
    telegram_id BIGINT, -- for Telegram linking
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    is_active BOOLEAN DEFAULT TRUE
);

-- API Keys for automation (n8n)
CREATE TABLE api_keys (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(100) NOT NULL,
    key_hash VARCHAR(255) UNIQUE NOT NULL, -- bcrypt hash of the plain key
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    rate_limit INTEGER DEFAULT 100, -- requests per minute
    allowed_ips INET[], -- optional IP allowlist
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    expires_at TIMESTAMP WITH TIME ZONE,
    is_active BOOLEAN DEFAULT TRUE
);

-- Sessions for JWT revocation
CREATE TABLE sessions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    revoked_at TIMESTAMP WITH TIME ZONE
);

-- Chart of Accounts (double-entry ledger)
CREATE TABLE accounts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    key VARCHAR(100) UNIQUE NOT NULL,
    name VARCHAR(100) NOT NULL,
    type VARCHAR(20) NOT NULL CHECK (type IN ('asset', 'liability', 'equity', 'income', 'expense')),
    description TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Seed default accounts
INSERT INTO accounts (key, name, type, description) VALUES
    ('bank_account', 'Bank Account', 'asset', 'Primary checking/savings account'),
    ('cash', 'Cash', 'asset', 'Cash on hand'),
    ('credit_card', 'Credit Card', 'liability', 'Outstanding credit card balance'),
    ('equity', 'Equity', 'equity', 'Owner equity'),
    ('income', 'Income', 'income', 'General income'),
    ('expense', 'Expense', 'expense', 'General expenses'),
    ('uncategorized', 'Uncategorized', 'expense', 'Temporary holding for imports');

-- Transactions (header)
CREATE TABLE transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    external_id VARCHAR(255), -- Bank-provided or deterministic hash for idempotency
    date DATE NOT NULL,
    description TEXT,
    payee VARCHAR(100),
    amount DECIMAL(15,2), -- Denormalized total amount (can be computed)
    currency VARCHAR(3) DEFAULT 'USD',
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    actor_type VARCHAR(20) DEFAULT 'user', -- user, api_key, telegram, system
    actor_id UUID, -- references users.id or api_keys.id or telegram_id
    source VARCHAR(50) -- e.g., 'manual', 'import', 'telegram', 'n8n'
);

-- Transaction Entries (legs)
CREATE TABLE entries (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id),
    debit DECIMAL(15,2) DEFAULT 0 CHECK (debit >= 0),
    credit DECIMAL(15,2) DEFAULT 0 CHECK (credit >= 0),
    description TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT debit_credit_check CHECK (debit > 0 OR credit > 0)
);

-- Audit Log (append-only)
CREATE TABLE audit_log (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    table_name VARCHAR(50) NOT NULL,
    record_id UUID NOT NULL,
    action VARCHAR(20) NOT NULL, -- INSERT, UPDATE, DELETE
    old_values JSONB,
    new_values JSONB,
    actor_type VARCHAR(20) NOT NULL,
    actor_id UUID,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Import Batches (track each import run)
CREATE TABLE import_batches (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    correlation_id VARCHAR(255) NOT NULL, -- Unique per import run
    source VARCHAR(100), -- 'n8n', 'manual', etc.
    file_name VARCHAR(255),
    total_records INTEGER,
    imported_records INTEGER,
    duplicates INTEGER,
    errors INTEGER,
    needs_review INTEGER,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    completed_at TIMESTAMP WITH TIME ZONE
);

-- Reconciliation Sessions (monthly close checkpoints)
CREATE TABLE reconciliation_sessions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    session_date DATE NOT NULL,
    period_type VARCHAR(20) NOT NULL CHECK (period_type IN ('monthly', 'quarterly', 'yearly')),
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    status VARCHAR(20) NOT NULL CHECK (status IN ('pending', 'in_progress', 'reconciled', 'closed')),
    closed_by UUID REFERENCES users(id),
    closed_at TIMESTAMP WITH TIME ZONE,
    closing_balances JSONB, -- {account_id: balance, ...}
    variance_notes TEXT,
    audit_trail JSONB, -- {entries_created: [...], adjustments: [...]}
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Reconciliation Entries (snapshot of balances at reconciliation)
CREATE TABLE reconciliation_entries (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    reconciliation_session_id UUID NOT NULL REFERENCES reconciliation_sessions(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id),
    system_balance DECIMAL(15,2) NOT NULL,
    reconciled_balance DECIMAL(15,2) NOT NULL,
    variance DECIMAL(15,2) NOT NULL,
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Improve audit log function to accept actor info via session variables
CREATE OR REPLACE FUNCTION audit_trigger_func()
RETURNS TRIGGER AS $$
DECLARE
    v_old JSONB;
    v_new JSONB;
    v_actor_type VARCHAR(20);
    v_actor_id UUID;
    v_current_user TEXT;
BEGIN
    -- Get actor info from session variables set by application
    v_current_user := current_setting('app.current_user', true);
    v_actor_type := COALESCE(current_setting('app.actor_type', true), 'system');
    v_actor_id := NULLIF(current_setting('app.actor_id', true), '')::UUID;
    
    IF TG_OP = 'INSERT' THEN
        v_new := to_jsonb(NEW);
        v_old := NULL;
    ELSIF TG_OP = 'UPDATE' THEN
        v_old := to_jsonb(OLD);
        v_new := to_jsonb(NEW);
    ELSIF TG_OP = 'DELETE' THEN
        v_old := to_jsonb(OLD);
        v_new := NULL;
    END IF;

    INSERT INTO audit_log (table_name, record_id, action, old_values, new_values, actor_type, actor_id)
    VALUES (TG_TABLE_NAME, COALESCE(NEW.id, OLD.id), TG_OP, v_old, v_new, v_actor_type, v_actor_id);

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Needs Review Queue
CREATE TABLE needs_review (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    transaction_id UUID REFERENCES transactions(id) ON DELETE CASCADE,
    reason TEXT NOT NULL, -- 'ambiguous_category', 'missing_payee', etc.
    status VARCHAR(20) DEFAULT 'pending', -- pending, approved, rejected, skipped
    reviewed_by UUID REFERENCES users(id),
    reviewed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- AI Suggestions (never direct writes)
CREATE TABLE ai_suggestions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    transaction_id UUID REFERENCES transactions(id) ON DELETE CASCADE,
    model VARCHAR(100) NOT NULL,
    confidence DECIMAL(4,3),
    suggestion JSONB NOT NULL, -- {category: 'food', payee: '...', splits: [...]}
    cost_estimate DECIMAL(10,4), -- in dollars
    user_accepted BOOLEAN,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Categories table (for grouping expenses/income)
CREATE TABLE categories (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(100) NOT NULL UNIQUE,
    type VARCHAR(20) NOT NULL CHECK (type IN ('expense', 'income', 'transfer')),
    parent_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    description TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Budgets table (monthly envelopes per category)
CREATE TABLE budgets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    category_id UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    amount DECIMAL(15,2) NOT NULL,
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    UNIQUE(category_id, period_start, period_end)
);

-- Rules table (merchant/category mapping, subscription detection)
CREATE TABLE rules (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(100) NOT NULL,
    pattern VARCHAR(255) NOT NULL,
    pattern_type VARCHAR(20) DEFAULT 'substring' CHECK (pattern_type IN ('substring', 'regex')),
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    account_key VARCHAR(100) REFERENCES accounts(key) ON DELETE SET NULL,
    action_type VARCHAR(20) DEFAULT 'categorize' CHECK (action_type IN ('categorize', 'attach', 'skip')),
    priority INTEGER DEFAULT 100,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Attachments table (receipts, statements)
CREATE TABLE attachments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    transaction_id UUID REFERENCES transactions(id) ON DELETE CASCADE,
    file_name VARCHAR(255) NOT NULL,
    file_type VARCHAR(50),
    storage_path VARCHAR(500) NOT NULL,
    uploaded_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    uploaded_by UUID REFERENCES users(id),
    description TEXT
);

-- Link categories to entries (optional, for reporting)
ALTER TABLE entries ADD COLUMN category_id UUID REFERENCES categories(id) ON DELETE SET NULL;

-- Create indexes for new tables
CREATE INDEX idx_categories_parent_id ON categories(parent_id);
CREATE INDEX idx_budgets_period ON budgets(period_start, period_end);
CREATE INDEX idx_rules_pattern ON rules(pattern);
CREATE INDEX idx_rules_priority ON rules(priority);
CREATE INDEX idx_attachments_transaction_id ON attachments(transaction_id);
CREATE INDEX idx_entries_category_id ON entries(category_id);

-- Apply audit triggers to new tables
CREATE TRIGGER audit_categories
AFTER INSERT OR UPDATE OR DELETE ON categories
FOR EACH ROW EXECUTE FUNCTION audit_trigger_func();

CREATE TRIGGER audit_budgets
AFTER INSERT OR UPDATE OR DELETE ON budgets
FOR EACH ROW EXECUTE FUNCTION audit_trigger_func();

CREATE TRIGGER audit_rules
AFTER INSERT OR UPDATE OR DELETE ON rules
FOR EACH ROW EXECUTE FUNCTION audit_trigger_func();

CREATE TRIGGER audit_attachments
AFTER INSERT OR UPDATE OR DELETE ON attachments
FOR EACH ROW EXECUTE FUNCTION audit_trigger_func();

-- Create indexes for performance
CREATE INDEX idx_transactions_external_id ON transactions(external_id);
CREATE INDEX idx_entries_transaction_id ON entries(transaction_id);
CREATE INDEX idx_entries_account_id ON entries(account_id);
CREATE INDEX idx_audit_log_created_at ON audit_log(created_at);
CREATE INDEX idx_import_batches_correlation_id ON import_batches(correlation_id);
CREATE INDEX idx_needs_review_status ON needs_review(status);
CREATE INDEX idx_ai_suggestions_transaction_id ON ai_suggestions(transaction_id);

-- Trigger function to enforce double-entry balancing
CREATE OR REPLACE FUNCTION check_transaction_balance()
RETURNS TRIGGER AS $$
DECLARE
    total_debit DECIMAL(15,2);
    total_credit DECIMAL(15,2);
BEGIN
    SELECT SUM(debit), SUM(credit) INTO total_debit, total_credit
    FROM entries WHERE transaction_id = NEW.transaction_id;

    IF total_debit IS NULL THEN total_debit := 0; END IF;
    IF total_credit IS NULL THEN total_credit := 0; END IF;

    -- Allow slight rounding differences up to 0.01
    IF ABS(total_debit - total_credit) > 0.01 THEN
        RAISE EXCEPTION 'Transaction % does not balance: debit=%, credit=%', NEW.transaction_id, total_debit, total_credit;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply trigger after each entry change
CREATE CONSTRAINT TRIGGER trigger_check_balance
AFTER INSERT OR UPDATE OR DELETE ON entries
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION check_transaction_balance();

-- Trigger function for audit log (on key tables)
CREATE OR REPLACE FUNCTION audit_trigger_func()
RETURNS TRIGGER AS $$
DECLARE
    v_old JSONB;
    v_new JSONB;
    v_actor_type VARCHAR(20) := 'system'; -- default, will be set by application
    v_actor_id UUID;
BEGIN
    IF TG_OP = 'INSERT' THEN
        v_new := to_jsonb(NEW);
        v_old := NULL;
    ELSIF TG_OP = 'UPDATE' THEN
        v_old := to_jsonb(OLD);
        v_new := to_jsonb(NEW);
    ELSIF TG_OP = 'DELETE' THEN
        v_old := to_jsonb(OLD);
        v_new := NULL;
    END IF;

    -- Note: actor_type and actor_id will be set by the application via session variables
    -- For now we insert placeholders; the backend will update later.
    INSERT INTO audit_log (table_name, record_id, action, old_values, new_values, actor_type, actor_id)
    VALUES (TG_TABLE_NAME, COALESCE(NEW.id, OLD.id), TG_OP, v_old, v_new, v_actor_type, v_actor_id);

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply audit triggers to critical tables
CREATE TRIGGER audit_transactions
AFTER INSERT OR UPDATE OR DELETE ON transactions
FOR EACH ROW EXECUTE FUNCTION audit_trigger_func();

CREATE TRIGGER audit_entries
AFTER INSERT OR UPDATE OR DELETE ON entries
FOR EACH ROW EXECUTE FUNCTION audit_trigger_func();

CREATE TRIGGER audit_accounts
AFTER INSERT OR UPDATE OR DELETE ON accounts
FOR EACH ROW EXECUTE FUNCTION audit_trigger_func();

-- View for ledger balance verification
CREATE VIEW ledger_balances AS
SELECT a.name, a.type, SUM(e.debit - e.credit) AS balance
FROM accounts a
LEFT JOIN entries e ON a.id = e.account_id
GROUP BY a.id, a.name, a.type
HAVING SUM(e.debit - e.credit) <> 0;

-- Helper function to create a balanced transaction (single call)
CREATE OR REPLACE FUNCTION create_balanced_transaction(
    p_external_id VARCHAR,
    p_date DATE,
    p_description TEXT,
    p_payee VARCHAR,
    p_actor_type VARCHAR,
    p_actor_id UUID,
    p_source VARCHAR,
    p_entries JSONB -- [{account_id: UUID, debit: numeric, credit: numeric, description: text}]
)
RETURNS UUID AS $$
DECLARE
    v_transaction_id UUID;
    v_entry JSONB;
    v_total_debit DECIMAL := 0;
    v_total_credit DECIMAL := 0;
BEGIN
    -- Validate entries
    FOR v_entry IN SELECT * FROM jsonb_array_elements(p_entries) LOOP
        v_total_debit := v_total_debit + (v_entry->>'debit')::DECIMAL;
        v_total_credit := v_total_credit + (v_entry->>'credit')::DECIMAL;
    END LOOP;

    IF ABS(v_total_debit - v_total_credit) > 0.01 THEN
        RAISE EXCEPTION 'Entries must balance: debit=%, credit=%', v_total_debit, v_total_credit;
    END IF;

    -- Insert transaction
    INSERT INTO transactions (external_id, date, description, payee, actor_type, actor_id, source)
    VALUES (p_external_id, p_date, p_description, p_payee, p_actor_type, p_actor_id, p_source)
    RETURNING id INTO v_transaction_id;

    -- Insert entries
    FOR v_entry IN SELECT * FROM jsonb_array_elements(p_entries) LOOP
        INSERT INTO entries (transaction_id, account_id, debit, credit, description)
        VALUES (
            v_transaction_id,
            (v_entry->>'account_id')::UUID,
            (v_entry->>'debit')::DECIMAL,
            (v_entry->>'credit')::DECIMAL,
            v_entry->>'description'
        );
    END LOOP;

    RETURN v_transaction_id;
END;
$$ LANGUAGE plpgsql;