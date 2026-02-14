const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

const app = express();
const PORT = process.env.PORT || 3000;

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

// Middleware to capture actor info from request (JWT or API key)
function authenticate(req, res, next) {
  // For now, assume system actor; later integrate JWT/API key validation
  req.actor_type = 'system';
  req.actor_id = null;
  next();
}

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
app.get('/api/transactions', async (req, res) => {
  try {
    // Return transactions with their entries (simplified)
    const result = await query(`
      SELECT t.id, t.external_id, t.date, t.description, t.payee, t.amount, t.currency,
             t.notes, t.created_at, t.actor_type, t.source,
             json_agg(json_build_object('account_id', e.account_id, 'debit', e.debit, 'credit', e.credit, 'description', e.description)) AS entries
      FROM transactions t
      LEFT JOIN entries e ON t.id = e.transaction_id
      GROUP BY t.id
      ORDER BY t.date DESC, t.created_at DESC
    `);
    res.json({ success: true, count: result.rows.length, data: result.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, error: 'Failed to retrieve transactions' });
  }
});

app.post('/api/transactions', async (req, res) => {
  // Legacy endpoint: create a simple two-entry transaction (bank ↔ expense/income)
  const { type, category, amount, description, date } = req.body;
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
      [date || new Date().toISOString().split('T')[0], description, parseFloat(amount), req.actor_type, req.actor_id, 'manual']
    );
    const transactionId = transactionResult.rows[0].id;

    // Create entries
    if (type === 'income') {
      // Credit Bank Account, Debit Income Account
      await query(
        'INSERT INTO entries (transaction_id, account_id, debit, credit, description) VALUES ($1, $2, $3, $4, $5)',
        [transactionId, bankAccountId, 0, parseFloat(amount), 'Income received']
      );
      await query(
        'INSERT INTO entries (transaction_id, account_id, debit, credit, description) VALUES ($1, $2, $3, $4, $5)',
        [transactionId, categoryId, parseFloat(amount), 0, 'Income']
      );
    } else {
      // Debit Bank Account, Credit Expense Account
      await query(
        'INSERT INTO entries (transaction_id, account_id, debit, credit, description) VALUES ($1, $2, $3, $4, $5)',
        [transactionId, bankAccountId, parseFloat(amount), 0, 'Expense paid']
      );
      await query(
        'INSERT INTO entries (transaction_id, account_id, debit, credit, description) VALUES ($1, $2, $3, $4, $5)',
        [transactionId, categoryId, 0, parseFloat(amount), category]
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

