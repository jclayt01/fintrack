const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
require('dotenv').config();

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

const app = express();
const PORT = process.env.PORT || 3000;
const RECEIPT_UPLOAD_DIR = process.env.RECEIPT_UPLOAD_DIR || path.join(__dirname, 'uploads', 'receipts');
const ALLOWED_RECEIPT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

fs.mkdirSync(RECEIPT_UPLOAD_DIR, { recursive: true });

function sanitizeFileName(fileName) {
  return fileName
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

const receiptStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, RECEIPT_UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const base = sanitizeFileName(path.basename(file.originalname || 'receipt', ext)) || 'receipt';
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}-${base}${ext}`);
  },
});

const receiptUpload = multer({
  storage: receiptStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_RECEIPT_MIME_TYPES.has(file.mimetype)) {
      cb(null, true);
      return;
    }
    cb(new Error('Unsupported file type. Upload JPG, PNG, WEBP, or PDF only.'));
  },
});

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// Request logging
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.path}`);
  next();
});

// PostgreSQL connection pool
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: false,
});

// Test database connection on startup
pool.connect((err, client, release) => {
  if (err) {
    console.error('Error connecting to PostgreSQL:', err.message);
  } else {
    console.log('✅ Connected to PostgreSQL');
    release();
  }
});

// Helper function to execute queries with error handling
async function query(text, params) {
  try {
    const result = await pool.query(text, params);
    return result;
  } catch (error) {
    console.error('Query error:', error.message);
    throw error;
  }
}

// Helper to set audit context (actor_type, actor_id) for triggers
async function setAuditContext(actor_type = 'system', actor_id = null) {
  // PostgreSQL allows setting session variables via SET LOCAL within a transaction
  // We'll handle this per request via middleware
  return { actor_type, actor_id };
}

// 

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs
  message: 'Too many requests from this IP, please try again later.',
});
app.use('/api/', limiter);

// Health check
app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    name: 'FinTrack API (PostgreSQL)',
    version: '1.0.0',
    endpoints: {
      transactions: '/api/transactions',
      import: '/api/import/transactions',
      accounts: '/api/accounts',
      balance: '/api/balance',
      summary: '/api/summary',
      audit: '/api/audit',
      categories: '/api/categories',
      budgets: '/api/budgets',
      rules: '/api/rules',
      attachments: '/api/attachments',
    },
  });
});

// ===========================
// Accounts API
// ===========================
app.get('/api/accounts', async (req, res) => {
  try {
    const result = await query('SELECT * FROM accounts WHERE is_active = TRUE ORDER BY type, name');
    res.json({ success: true, data: result.rows });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to retrieve accounts' });
  }
});

// ===========================
// Transactions API (legacy)
// ===========================
app.get('/api/transactions', authenticate, async (req, res) => {
  try {
    // Return transactions with their entries (simplified) for the authenticated user
    const result = await query(`
      SELECT t.id, t.external_id, t.date, t.description, t.payee, t.amount, t.currency,
             t.notes, t.created_at, t.actor_type, t.source,
             json_agg(json_build_object('account_id', e.account_id, 'debit', e.debit, 'credit', e.credit, 'description', e.description)) AS entries
      FROM transactions t
      LEFT JOIN entries e ON t.id = e.transaction_id
      WHERE t.actor_id = $1
      GROUP BY t.id
      ORDER BY t.date DESC, t.created_at DESC
    `, [req.actor_id]);
    res.json({ success: true, count: result.rows.length, data: result.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, error: 'Failed to retrieve transactions' });
  }
});

app.post('/api/transactions', authenticate, async (req, res) => {
  // Legacy endpoint: create a simple two-entry transaction (bank ↔ expense/income)
  const { type, category, amount, description, date, source } = req.body;
  if (!type || !category || !amount || !description) {
    return res.status(400).json({ success: false, error: 'Missing required fields' });
  }
  if (!['expense', 'income'].includes(type)) {
    return res.status(400).json({ success: false, error: 'Type must be "expense" or "income"' });
  }
  if (isNaN(amount) || amount <= 0) {
    return res.status(400).json({ success: false, error: 'Amount must be positive' });
  }

  try {
    // Start transaction
    await query('BEGIN');

    // Get account IDs for 'Bank Account' and the category (or 'Uncategorized')
    const bankAccountResult = await query("SELECT id FROM accounts WHERE name = 'Bank Account' AND is_active = TRUE");
    if (bankAccountResult.rows.length === 0) {
      throw new Error('Bank Account not found');
    }
    const bankAccountId = bankAccountResult.rows[0].id;

    let categoryId;
    if (type === 'income') {
      // For income, credit bank account, debit income account
      const incomeResult = await query("SELECT id FROM accounts WHERE name = 'Income' AND is_active = TRUE");
      if (incomeResult.rows.length === 0) throw new Error('Income account not found');
      categoryId = incomeResult.rows[0].id;
    } else {
      // For expense, debit bank account, credit expense account
      // Find account by name (category) or fallback to 'Expense'
      const accountResult = await query("SELECT id FROM accounts WHERE name ILIKE $1 AND is_active = TRUE", [category]);
      if (accountResult.rows.length === 0) {
        const expenseResult = await query("SELECT id FROM accounts WHERE name = 'Expense' AND is_active = TRUE");
        if (expenseResult.rows.length === 0) throw new Error('Expense account not found');
        categoryId = expenseResult.rows[0].id;
      } else {
        categoryId = accountResult.rows[0].id;
      }
    }

    // Create transaction
    const transactionResult = await query(
      `INSERT INTO transactions (date, description, amount, actor_type, actor_id, source)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [date || new Date().toISOString().split('T')[0], description, parseFloat(amount), req.actor_type, req.actor_id, source || 'manual']
    );
    const transactionId = transactionResult.rows[0].id;

    // Create entries (proper double-entry accounting)
    if (type === 'income') {
      // Income: DEBIT Bank Account (increase asset), CREDIT Income Account
      await query(
        'INSERT INTO entries (transaction_id, account_id, debit, credit, description) VALUES ($1, $2, $3, $4, $5)',
        [transactionId, bankAccountId, parseFloat(amount), 0, 'Income received']
      );
      await query(
        'INSERT INTO entries (transaction_id, account_id, debit, credit, description) VALUES ($1, $2, $3, $4, $5)',
        [transactionId, categoryId, 0, parseFloat(amount), 'Income']
      );
    } else {
      // Expense: CREDIT Bank Account (decrease asset), DEBIT Expense Account
      await query(
        'INSERT INTO entries (transaction_id, account_id, debit, credit, description) VALUES ($1, $2, $3, $4, $5)',
        [transactionId, bankAccountId, 0, parseFloat(amount), 'Expense paid']
      );
      await query(
        'INSERT INTO entries (transaction_id, account_id, debit, credit, description) VALUES ($1, $2, $3, $4, $5)',
        [transactionId, categoryId, parseFloat(amount), 0, category]
      );
    }

    await query('COMMIT');

    res.json({ success: true, message: 'Transaction added successfully', transactionId });
  } catch (error) {
    await query('ROLLBACK');
    console.error(error);
    res.status(500).json({ success: false, error: error.message || 'Failed to create transaction' });
  }
});

app.delete('/api/transactions/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const result = await query('DELETE FROM transactions WHERE id = $1 RETURNING id', [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Transaction not found' });
    }
    res.json({ success: true, message: 'Transaction deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to delete transaction' });
  }
});

// ===========================
// Import Endpoint (idempotent)
// ===========================
app.post('/api/import/transactions', authenticate, async (req, res) => {
  // Accepts an array of normalized transactions
  // Each transaction: { external_id?, date, description, payee?, amount, currency?, entries: [{account_id, debit, credit, description, category_id?}], category_hint?, needs_review?, source? }
  const transactions = Array.isArray(req.body) ? req.body : [req.body];
  if (transactions.length === 0) {
    return res.status(400).json({ success: false, error: 'No transactions provided' });
  }

  // Fetch active rules for categorization
  let rules = [];
  try {
    const ruleResult = await query('SELECT * FROM rules WHERE is_active = TRUE ORDER BY priority DESC');
    rules = ruleResult.rows;
  } catch (err) {
    console.error('Failed to fetch rules:', err);
    // Continue without rules
  }

  // Helper to match pattern
  const matchesPattern = (text, pattern, patternType) => {
    if (!text || !pattern) return false;
    if (patternType === 'regex') {
      try {
        const regex = new RegExp(pattern, 'i');
        return regex.test(text);
      } catch (e) {
        return false;
      }
    } else { // substring
      return text.toLowerCase().includes(pattern.toLowerCase());
    }
  };

  // Helper to apply rules to a transaction
  const applyRules = (tx) => {
    const searchText = `${tx.description || ''} ${tx.payee || ''}`.trim();
    for (const rule of rules) {
      if (matchesPattern(searchText, rule.pattern, rule.pattern_type)) {
        return {
          category_id: rule.category_id,
          account_key: rule.account_key,
          action_type: rule.action_type,
          needs_review: rule.action_type === 'categorize' ? false : true,
        };
      }
    }
    return null;
  };

  const results = [];
  let totalImported = 0;
  let totalDuplicates = 0;
  let totalErrors = 0;
  let totalNeedsReview = 0;

  for (const tx of transactions) {
    try {
      // Compute external_id if missing
      let external_id = tx.external_id;
      if (!external_id) {
        // Deterministic hash: source + date + amount + description (normalized)
        const crypto = require('crypto');
        const normalized = `${tx.source || 'import'}|${tx.date}|${tx.amount}|${tx.description || ''}`.toLowerCase();
        external_id = crypto.createHash('md5').update(normalized).digest('hex');
      }

      // Check for duplicate external_id
      const duplicateCheck = await query('SELECT id FROM transactions WHERE external_id = $1', [external_id]);
      if (duplicateCheck.rows.length > 0) {
        results.push({ external_id, status: 'duplicate', transactionId: duplicateCheck.rows[0].id });
        totalDuplicates++;
        continue;
      }

      // Determine if needs review (explicit flag or rule suggestion)
      let needsReview = tx.needs_review || false;
      let ruleMatch = null;

      // Apply rules if entries not provided (or to suggest category)
      if (!tx.entries || tx.entries.length === 0) {
        ruleMatch = applyRules(tx);
        if (ruleMatch) {
          if (ruleMatch.action_type === 'categorize' && ruleMatch.category_id) {
            // We'll create entries later
          } else {
            needsReview = true;
          }
        } else {
          needsReview = true; // No rule matched
        }
      }

      // Start transaction
      await query('BEGIN');

      // Create transaction header
      const txResult = await query(
        `INSERT INTO transactions (external_id, date, description, payee, amount, currency, actor_type, actor_id, source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          external_id,
          tx.date,
          tx.description,
          tx.payee || null,
          tx.amount,
          tx.currency || 'USD',
          req.actor_type,
          req.actor_id,
          tx.source || 'import',
        ]
      );
      const transactionId = txResult.rows[0].id;

      // Insert entries (must balance)
      let totalDebit = 0;
      let totalCredit = 0;

      if (tx.entries && tx.entries.length > 0) {
        for (const entry of tx.entries) {
          totalDebit += entry.debit || 0;
          totalCredit += entry.credit || 0;
          await query(
            'INSERT INTO entries (transaction_id, account_id, debit, credit, description, category_id) VALUES ($1, $2, $3, $4, $5, $6)',
            [transactionId, entry.account_id, entry.debit || 0, entry.credit || 0, entry.description || null, entry.category_id || null]
          );
        }
      } else {
        // No entries provided: create a simple two-entry transaction (bank vs category)
        // Determine category_id from rule or default Uncategorized
        let categoryId = ruleMatch && ruleMatch.category_id ? ruleMatch.category_id : null;
        if (!categoryId) {
          // Get Uncategorized category id
          const catResult = await query("SELECT id FROM categories WHERE name = 'Uncategorized'");
          if (catResult.rows.length > 0) categoryId = catResult.rows[0].id;
        }
        // Determine account_id for the other side (Bank Account default)
        const accountKey = ruleMatch && ruleMatch.account_key ? ruleMatch.account_key : 'bank_account';
        const accountResult = await query("SELECT id FROM accounts WHERE key = $1 OR name ILIKE $1", [accountKey]);
        const accountId = accountResult.rows.length > 0 ? accountResult.rows[0].id : null;
        if (!accountId) {
          // fallback to generic expense/income account? We'll just fail.
          throw new Error('No account found for key: ' + accountKey);
        }
        // Determine if income or expense based on amount sign
        const isIncome = tx.amount > 0;
        // If income: credit bank account, debit income account (or category's account)
        // If expense: debit bank account, credit expense account (or category's account)
        // We'll need to map category to an account? For now, use the same accountId as the category side? Actually we need two accounts: bank and category.
        // Let's assume the category is an expense category; we need to find an expense account linked to that category (maybe via rules). Simpler: use generic expense/income accounts.
        // We'll just use the generic 'Expense' or 'Income' accounts.
        const genericAccountName = isIncome ? 'Income' : 'Expense';
        const genericResult = await query("SELECT id FROM accounts WHERE name = $1", [genericAccountName]);
        const genericAccountId = genericResult.rows.length > 0 ? genericResult.rows[0].id : null;
        if (!genericAccountId) throw new Error('Generic account not found');

        // Create entries
        if (isIncome) {
          // Credit Bank Account (or generic), Debit Income Account
          await query(
            'INSERT INTO entries (transaction_id, account_id, debit, credit, description, category_id) VALUES ($1, $2, $3, $4, $5, $6)',
            [transactionId, accountId, 0, Math.abs(tx.amount), 'Income received', categoryId]
          );
          await query(
            'INSERT INTO entries (transaction_id, account_id, debit, credit, description, category_id) VALUES ($1, $2, $3, $4, $5, $6)',
            [transactionId, genericAccountId, Math.abs(tx.amount), 0, 'Income', categoryId]
          );
        } else {
          // Debit Bank Account, Credit Expense Account
          await query(
            'INSERT INTO entries (transaction_id, account_id, debit, credit, description, category_id) VALUES ($1, $2, $3, $4, $5, $6)',
            [transactionId, accountId, Math.abs(tx.amount), 0, 'Expense paid', categoryId]
          );
          await query(
            'INSERT INTO entries (transaction_id, account_id, debit, credit, description, category_id) VALUES ($1, $2, $3, $4, $5, $6)',
            [transactionId, genericAccountId, 0, Math.abs(tx.amount), 'Expense', categoryId]
          );
        }
        totalDebit = Math.abs(tx.amount);
        totalCredit = Math.abs(tx.amount);
      }

      // Verify balance (allow small rounding differences)
      if (Math.abs(totalDebit - totalCredit) > 0.01) {
        await query('ROLLBACK');
        throw new Error(`Entries do not balance: debit=${totalDebit}, credit=${totalCredit}`);
      }

      // If needs review, create a needs_review entry
      if (needsReview) {
        await query(
          'INSERT INTO needs_review (transaction_id, reason, status) VALUES ($1, $2, $3)',
          [transactionId, 'Rule mismatch or missing category', 'pending']
        );
        totalNeedsReview++;
      }

      await query('COMMIT');
      results.push({ external_id, status: 'imported', transactionId, needsReview });
      totalImported++;
    } catch (error) {
      await query('ROLLBACK');
      console.error('Import error:', error);
      results.push({ external_id: tx.external_id || 'unknown', status: 'error', error: error.message });
      totalErrors++;
    }
  }

  // Log import batch (simplified)
  try {
    const correlationId = require('crypto').randomBytes(8).toString('hex');
    await query(
      `INSERT INTO import_batches (correlation_id, source, total_records, imported_records, duplicates, errors, needs_review, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
      ['import-' + correlationId, 'api', transactions.length, totalImported, totalDuplicates, totalErrors, totalNeedsReview]
    );
  } catch (err) {
    console.error('Failed to log import batch:', err);
  }

  res.json({
    success: true,
    summary: {
      total: transactions.length,
      imported: totalImported,
      duplicates: totalDuplicates,
      errors: totalErrors,
      needs_review: totalNeedsReview,
    },
    results,
  });
});

// ===========================
// Balance & Summary (legacy)
// ===========================
app.get('/api/balance', async (req, res) => {
  try {
    const result = await query(`
      SELECT 
        SUM(CASE WHEN e.debit > 0 THEN e.debit ELSE 0 END) AS income,
        SUM(CASE WHEN e.credit > 0 THEN e.credit ELSE 0 END) AS expenses,
        SUM(e.debit - e.credit) AS balance
      FROM entries e
      JOIN accounts a ON e.account_id = a.id
      WHERE a.name = 'Bank Account'
    `);
    const row = result.rows[0] || { income: 0, expenses: 0, balance: 0 };
    res.json({ success: true, data: row });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to calculate balance' });
  }
});

app.get('/api/summary', authenticate, async (req, res) => {
  try {
    // Overall income, expenses, balance for authenticated user
    const overall = await query(`
      SELECT 
        (SELECT SUM(e.debit) 
         FROM entries e 
         JOIN transactions t ON e.transaction_id = t.id
         JOIN accounts a ON e.account_id = a.id 
         WHERE a.type = 'income' AND t.actor_id = $1) AS income,
        (SELECT SUM(e.credit) 
         FROM entries e 
         JOIN transactions t ON e.transaction_id = t.id
         JOIN accounts a ON e.account_id = a.id 
         WHERE a.type = 'expense' AND t.actor_id = $1) AS expenses,
        (SELECT SUM(e.debit - e.credit)
         FROM entries e
         JOIN transactions t ON e.transaction_id = t.id
         JOIN accounts a ON e.account_id = a.id
         WHERE a.key = 'bank_account' AND t.actor_id = $1) AS balance
    `, [req.actor_id]);
    
    const transactionCount = await query('SELECT COUNT(*) FROM transactions WHERE actor_id = $1', [req.actor_id]);
    
    // Spending by category (expense accounts) for authenticated user
    const spendingByCategory = await query(`
      SELECT a.name AS category, SUM(e.credit) AS total
      FROM entries e
      JOIN transactions t ON e.transaction_id = t.id
      JOIN accounts a ON e.account_id = a.id
      WHERE a.type = 'expense' AND e.credit > 0 AND t.actor_id = $1
      GROUP BY a.name
    `, [req.actor_id]);
    
    // Get budgets for the user (simplified - getting all budgets for now)
    const budgetResult = await query(`
      SELECT c.name AS category, b.amount
      FROM budgets b
      JOIN categories c ON b.category_id = c.id
    `);
    
    const budget = {};
    budgetResult.rows.forEach(row => {
      budget[row.category] = parseFloat(row.amount);
    });

    res.json({
      success: true,
      data: {
        income: overall.rows[0]?.income || 0,
        expenses: overall.rows[0]?.expenses || 0,
        balance: overall.rows[0]?.balance || 0,
        transactionCount: parseInt(transactionCount.rows[0]?.count || 0),
        spendingByCategory: spendingByCategory.rows.reduce((obj, row) => { obj[row.category] = parseFloat(row.total); return obj; }, {}),
        budget,
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, error: 'Failed to generate summary' });
  }
});

// ===========================
// Audit Log Retrieval
// ===========================
app.get('/api/audit', async (req, res) => {
  try {
    const result = await query('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 100');
    res.json({ success: true, data: result.rows });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to retrieve audit log' });
  }
});

// ===========================
// Categories API (read-only)
// ===========================
app.get('/api/categories', async (req, res) => {
  try {
    const result = await query('SELECT * FROM categories WHERE is_active = TRUE ORDER BY type, name');
    res.json({ success: true, data: result.rows });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to retrieve categories' });
  }
});

// ===========================
// Budgets API
// ===========================
app.get('/api/budgets', async (req, res) => {
  try {
    const result = await query(`
      SELECT b.*, c.name AS category_name, c.type AS category_type
      FROM budgets b
      JOIN categories c ON b.category_id = c.id
      ORDER BY b.period_start DESC, c.name
    `);
    res.json({ success: true, data: result.rows });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to retrieve budgets' });
  }
});

app.post('/api/budgets', async (req, res) => {
  const { category_id, period_start, period_end, amount, notes } = req.body;
  if (!category_id || !period_start || !period_end || amount == null) {
    return res.status(400).json({ success: false, error: 'Missing required fields' });
  }
  try {
    const result = await query(
      'INSERT INTO budgets (category_id, period_start, period_end, amount, notes) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [category_id, period_start, period_end, amount, notes]
    );
    res.json({ success: true, data: result.rows[0] });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to create budget' });
  }
});

app.put('/api/budgets/:id', async (req, res) => {
  const { id } = req.params;
  const { category_id, period_start, period_end, amount, notes } = req.body;
  try {
    const result = await query(
      `UPDATE budgets SET category_id = $1, period_start = $2, period_end = $3, amount = $4, notes = $5, updated_at = NOW()
       WHERE id = $6 RETURNING *`,
      [category_id, period_start, period_end, amount, notes, id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Budget not found' });
    }
    res.json({ success: true, data: result.rows[0] });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to update budget' });
  }
});

app.delete('/api/budgets/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const result = await query('DELETE FROM budgets WHERE id = $1 RETURNING id', [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Budget not found' });
    }
    res.json({ success: true, message: 'Budget deleted' });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to delete budget' });
  }
});

// ===========================
// Budget API (compatible with FinTrack Bot)
// ===========================
app.get('/api/budget', async (req, res) => {
  console.log('DEBUG: /api/budget GET handler called');
  // Return a simple mapping of category name to amount for current month
  try {
    // Get current month period
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);

    // Get budgets for current month
    const result = await query(`
      SELECT c.name AS category_name, b.amount
      FROM budgets b
      JOIN categories c ON b.category_id = c.id
      WHERE b.period_start <= $1 AND b.period_end >= $2
    `, [endOfMonth, startOfMonth]);

    // Build mapping
    const budgetMap = {};
    result.rows.forEach(row => {
      // Map category names to bot's expected names
      const botCategory = mapCategoryToBot(row.category_name);
      if (botCategory) {
        budgetMap[botCategory] = parseFloat(row.amount);
      }
    });

    // Ensure all expected categories exist (with 0)
    const expectedCategories = ['food', 'transport', 'entertainment', 'bills', 'shopping', 'health', 'other'];
    expectedCategories.forEach(cat => {
      if (!(cat in budgetMap)) {
        budgetMap[cat] = 0;
      }
    });

    res.json({ success: true, data: budgetMap });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, error: 'Failed to retrieve budget' });
  }
});

app.post('/api/budget', async (req, res) => {
  // Accepts mapping like { food: 500 }
  const budgetData = req.body;
  const validCategories = ['food', 'transport', 'entertainment', 'bills', 'shopping', 'health', 'other'];
  const errors = [];

  // Validate
  for (const [category, amount] of Object.entries(budgetData)) {
    if (!validCategories.includes(category)) {
      errors.push(`Invalid category: ${category}`);
    }
    if (isNaN(amount) || amount < 0) {
      errors.push(`Invalid amount for ${category}: ${amount}`);
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({ success: false, error: errors.join(', ') });
  }

  // Get current month period
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);

  try {
    // For each category, find or create budget row
    for (const [category, amount] of Object.entries(budgetData)) {
      const categoryName = mapBotToCategory(category);
      // Find category ID
      const catResult = await query('SELECT id FROM categories WHERE name = $1', [categoryName]);
      if (catResult.rows.length === 0) {
        throw new Error(`Category ${categoryName} not found`);
      }
      const categoryId = catResult.rows[0].id;

      // Check if budget already exists for this category and period
      const existing = await query(`
        SELECT id FROM budgets
        WHERE category_id = $1 AND period_start = $2 AND period_end = $3
      `, [categoryId, startOfMonth, endOfMonth]);

      if (existing.rows.length > 0) {
        // Update
        await query(`
          UPDATE budgets SET amount = $1, updated_at = NOW()
          WHERE id = $2
        `, [amount, existing.rows[0].id]);
      } else {
        // Insert
        await query(`
          INSERT INTO budgets (category_id, period_start, period_end, amount, notes)
          VALUES ($1, $2, $3, $4, $5)
        `, [categoryId, startOfMonth, endOfMonth, amount, `Auto-created by bot ${new Date().toISOString()}`]);
      }
    }

    res.json({ success: true, message: 'Budget updated successfully' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, error: error.message || 'Failed to update budget' });
  }
});

// Helper mapping functions
function mapCategoryToBot(categoryName) {
  const mapping = {
    'Groceries': 'food',
    'Dining': 'food',
    'Transportation': 'transport',
    'Entertainment': 'entertainment',
    'Utilities': 'bills',
    'Shopping': 'shopping',
    'Healthcare': 'health',
    'Uncategorized': 'other'
  };
  return mapping[categoryName] || null;
}

function mapBotToCategory(botCategory) {
  const mapping = {
    'food': 'Groceries',
    'transport': 'Transportation',
    'entertainment': 'Entertainment',
    'bills': 'Utilities',
    'shopping': 'Shopping',
    'health': 'Healthcare',
    'other': 'Uncategorized'
  };
  return mapping[botCategory] || 'Uncategorized';
}

// ===========================
// Rules API
// ===========================
app.get('/api/rules', async (req, res) => {
  try {
    const result = await query(`
      SELECT r.*, c.name AS category_name
      FROM rules r
      LEFT JOIN categories c ON r.category_id = c.id
      ORDER BY r.priority DESC, r.name
    `);
    res.json({ success: true, data: result.rows });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to retrieve rules' });
  }
});

app.post('/api/rules', async (req, res) => {
  const { name, pattern, pattern_type, category_id, account_key, action_type, priority, is_active } = req.body;
  if (!name || !pattern) {
    return res.status(400).json({ success: false, error: 'Missing required fields' });
  }
  try {
    const result = await query(
      `INSERT INTO rules (name, pattern, pattern_type, category_id, account_key, action_type, priority, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [name, pattern, pattern_type, category_id, account_key, action_type, priority, is_active]
    );
    res.json({ success: true, data: result.rows[0] });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to create rule' });
  }
});

app.put('/api/rules/:id', async (req, res) => {
  const { id } = req.params;
  const { name, pattern, pattern_type, category_id, account_key, action_type, priority, is_active } = req.body;
  try {
    const result = await query(
      `UPDATE rules SET name = $1, pattern = $2, pattern_type = $3, category_id = $4, account_key = $5, action_type = $6, priority = $7, is_active = $8, updated_at = NOW()
       WHERE id = $9 RETURNING *`,
      [name, pattern, pattern_type, category_id, account_key, action_type, priority, is_active, id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Rule not found' });
    }
    res.json({ success: true, data: result.rows[0] });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to update rule' });
  }
});

app.delete('/api/rules/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const result = await query('DELETE FROM rules WHERE id = $1 RETURNING id', [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Rule not found' });
    }
    res.json({ success: true, message: 'Rule deleted' });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to delete rule' });
  }
});

// ===========================
// Attachments API
// ===========================
app.get('/api/attachments', authenticate, async (req, res) => {
  try {
    const result = await query(`
      SELECT a.*, t.description AS transaction_description
      FROM attachments a
      LEFT JOIN transactions t ON a.transaction_id = t.id
      WHERE a.uploaded_by = $1 OR t.actor_id = $1
      ORDER BY a.uploaded_at DESC
    `, [req.actor_id]);
    res.json({ success: true, data: result.rows });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to retrieve attachments' });
  }
});

app.post('/api/attachments', authenticate, async (req, res) => {
  // Placeholder: expect JSON with transaction_id, file_name, file_type, storage_path, description
  // Actual file upload should be handled separately (e.g., via multipart/form-data with multer)
  const { transaction_id, file_name, file_type, storage_path, description } = req.body;
  if (!file_name || !storage_path) {
    return res.status(400).json({ success: false, error: 'Missing required fields' });
  }
  try {
    const result = await query(
      `INSERT INTO attachments (transaction_id, file_name, file_type, storage_path, description, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [transaction_id, file_name, file_type, storage_path, description, req.actor_id]
    );
    res.json({ success: true, data: result.rows[0] });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to create attachment record' });
  }
});

app.delete('/api/attachments/:id', authenticate, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await query(
      `DELETE FROM attachments
       WHERE id = $1
         AND (
           uploaded_by = $2
           OR transaction_id IN (SELECT id FROM transactions WHERE actor_id = $2)
         )
       RETURNING id`,
      [id, req.actor_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Attachment not found' });
    }
    res.json({ success: true, message: 'Attachment deleted' });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to delete attachment' });
  }
});

// ===========================
// Receipt Intake API (OCR queue)
// ===========================
app.get('/api/intake/receipts', authenticate, async (req, res) => {
  const parsed = parseInt(req.query.limit, 10);
  const limit = Number.isNaN(parsed) ? 10 : Math.max(1, Math.min(parsed, 50));

  try {
    const result = await query(
      `SELECT id, transaction_id, file_name, file_type, storage_path, uploaded_at, description
       FROM attachments
       WHERE uploaded_by = $1
         AND description LIKE '[OCR_PENDING]%'
       ORDER BY uploaded_at DESC
       LIMIT $2`,
      [req.actor_id, limit]
    );

    const rows = result.rows.map((row) => ({
      ...row,
      status: 'queued_for_ocr',
    }));

    res.json({ success: true, count: rows.length, data: rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, error: 'Failed to load receipt intake queue' });
  }
});

app.post('/api/intake/receipts', authenticate, (req, res) => {
  receiptUpload.single('receipt')(req, res, async (uploadError) => {
    if (uploadError) {
      return res.status(400).json({ success: false, error: uploadError.message });
    }

    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No receipt file uploaded' });
    }

    const transactionId = req.body.transaction_id && req.body.transaction_id !== '' ? req.body.transaction_id : null;
    const source = (req.body.source || 'manual_upload').toString().slice(0, 80);
    const merchantHint = (req.body.merchant_hint || '').toString().slice(0, 120);
    const receiptDescription = merchantHint
      ? `[OCR_PENDING] source=${source}; merchant_hint=${merchantHint}`
      : `[OCR_PENDING] source=${source}`;
    const relativePath = path.relative(__dirname, req.file.path).split(path.sep).join('/');

    try {
      const result = await query(
        `INSERT INTO attachments (transaction_id, file_name, file_type, storage_path, uploaded_by, description)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, transaction_id, file_name, file_type, storage_path, uploaded_at, uploaded_by, description`,
        [
          transactionId,
          req.file.originalname || req.file.filename,
          req.file.mimetype,
          relativePath,
          req.actor_id,
          receiptDescription,
        ]
      );

      res.status(201).json({
        success: true,
        message: 'Receipt uploaded and queued for OCR',
        data: {
          ...result.rows[0],
          status: 'queued_for_ocr',
          size_bytes: req.file.size,
        },
      });
    } catch (error) {
      try {
        fs.unlinkSync(req.file.path);
      } catch (cleanupError) {
        console.error('Failed to cleanup uploaded file after DB error:', cleanupError.message);
      }

      console.error(error);
      res.status(500).json({ success: false, error: 'Failed to queue receipt for OCR' });
    }
  });
});

// ===========================
// Authentication API
// ===========================

// Update authenticate middleware to actually validate JWT
function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'No authentication token provided' });
  }

  const token = authHeader.substring(7); // Remove "Bearer "
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.actor_type = 'user';
    req.actor_id = decoded.userId;
    req.user = decoded;
    next();
  } catch (error) {
    return res.status(401).json({ success: false, error: 'Invalid or expired token' });
  }
}

// Register endpoint
app.post('/api/auth/register', async (req, res) => {
  const { username, password, email } = req.body;
  
  if (!username || !password) {
    return res.status(400).json({ success: false, error: 'Username and password are required' });
  }

  if (password.length < 6) {
    return res.status(400).json({ success: false, error: 'Password must be at least 6 characters' });
  }

  try {
    // Check if user already exists
    const existingUser = await query('SELECT id FROM users WHERE username = $1 OR email = $2', [username, email]);
    if (existingUser.rows.length > 0) {
      return res.status(400).json({ success: false, error: 'Username or email already exists' });
    }

    // Hash password
    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(password, saltRounds);

    // Create user
    const result = await query(
      'INSERT INTO users (username, password_hash, email) VALUES ($1, $2, $3) RETURNING id, username, email, created_at',
      [username, passwordHash, email]
    );

    const user = result.rows[0];
    
    // Generate JWT token
    const token = jwt.sign(
      { userId: user.id, username: user.username },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.json({
      success: true,
      data: {
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          created_at: user.created_at
        },
        token
      }
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ success: false, error: 'Failed to register user' });
  }
});

// Login endpoint
app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body;
  
  if (!username || !password) {
    return res.status(400).json({ success: false, error: 'Username and password are required' });
  }

  try {
    // Find user
    const result = await query(
      'SELECT id, username, email, password_hash, is_active FROM users WHERE username = $1',
      [username]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ success: false, error: 'Invalid credentials' });
    }

    const user = result.rows[0];
    
    if (!user.is_active) {
      return res.status(401).json({ success: false, error: 'Account is not active' });
    }

    // Verify password
    const isValidPassword = await bcrypt.compare(password, user.password_hash);
    if (!isValidPassword) {
      return res.status(401).json({ success: false, error: 'Invalid credentials' });
    }

    // Generate JWT token
    const token = jwt.sign(
      { userId: user.id, username: user.username },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.json({
      success: true,
      data: {
        user: {
          id: user.id,
          username: user.username,
          email: user.email
        },
        token
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ success: false, error: 'Failed to login' });
  }
});

// Get current user (requires authentication)
app.get('/api/auth/me', authenticate, async (req, res) => {
  try {
    const result = await query(
      'SELECT id, username, email, telegram_id, created_at, updated_at FROM users WHERE id = $1',
      [req.actor_id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({ success: false, error: 'Failed to get user' });
  }
});

// ===========================
// Error Handlers
// ===========================
app.use('*', (req, res) => {
  res.status(404).json({ success: false, error: 'Endpoint not found' });
});

app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ success: false, error: 'Internal server error' });
});

// Start server
app.listen(PORT, () => {
  console.log(`
==========================================
  FinTrack API Server (PostgreSQL)
==========================================
Server running on: http://localhost:${PORT}
Database: ${process.env.DATABASE_URL ? 'connected' : 'not configured'}
==========================================
  `);
});

process.on('SIGTERM', async () => {
  console.log('SIGTERM received, closing PostgreSQL pool');
  await pool.end();
  process.exit(0);
});
