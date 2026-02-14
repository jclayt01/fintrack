-- Migration: Add missing tables for FinTrack v2 design
-- Run this after the initial init.sql

-- Add key column to accounts for mapping with account_key
ALTER TABLE accounts ADD COLUMN key VARCHAR(100) UNIQUE;
UPDATE accounts SET key = LOWER(REPLACE(name, ' ', '_'));
ALTER TABLE accounts ALTER COLUMN key SET NOT NULL;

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
    pattern VARCHAR(255) NOT NULL, -- regex or simple substring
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
    storage_path VARCHAR(500) NOT NULL, -- e.g., S3 key or local path
    uploaded_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    uploaded_by UUID REFERENCES users(id),
    description TEXT
);

-- Link categories to entries (optional, for reporting)
ALTER TABLE entries ADD COLUMN category_id UUID REFERENCES categories(id) ON DELETE SET NULL;

-- Indexes
CREATE INDEX idx_categories_parent_id ON categories(parent_id);
CREATE INDEX idx_budgets_period ON budgets(period_start, period_end);
CREATE INDEX idx_rules_pattern ON rules(pattern);
CREATE INDEX idx_rules_priority ON rules(priority);
CREATE INDEX idx_attachments_transaction_id ON attachments(transaction_id);
CREATE INDEX idx_entries_category_id ON entries(category_id);

-- Update audit triggers for new tables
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

-- Seed default categories (optional)
INSERT INTO categories (name, type, description) VALUES
    ('Groceries', 'expense', 'Food and household supplies'),
    ('Dining', 'expense', 'Restaurants and takeout'),
    ('Transportation', 'expense', 'Fuel, public transit, rideshare'),
    ('Utilities', 'expense', 'Electricity, water, gas, internet'),
    ('Healthcare', 'expense', 'Medical, dental, pharmacy'),
    ('Entertainment', 'expense', 'Movies, games, hobbies'),
    ('Shopping', 'expense', 'Clothing, electronics, gifts'),
    ('Income', 'income', 'Salary, wages, deposits'),
    ('Savings', 'income', 'Transfers to savings'),
    ('Uncategorized', 'expense', 'Default category for unknown expenses');

-- Map existing accounts to categories (optional)
-- You can later set rules to map merchants to categories.