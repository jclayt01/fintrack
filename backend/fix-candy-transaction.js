const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: false });

async function fixCandy() {
  console.log('Starting fix for candy transaction...');
  try {
    // Get account IDs
    const accounts = await pool.query("SELECT id, name FROM accounts WHERE name IN ('Bank Account', 'Expense')");
    const bankAccountId = accounts.rows.find(a => a.name === 'Bank Account').id;
    const expenseAccountId = accounts.rows.find(a => a.name === 'Expense').id;
    
    // Get the candy transaction ID
    const txResult = await pool.query(
      "SELECT id FROM transactions WHERE description = 'candy for kids' ORDER BY created_at DESC LIMIT 1"
    );
    
    if (txResult.rows.length === 0) {
      console.log('No candy transaction found');
      await pool.end();
      return;
    }
    
    const txId = txResult.rows[0].id;
    console.log(`Fixing transaction: ${txId}`);
    
    // Delete old entries
    await pool.query('BEGIN');
    await pool.query('DELETE FROM entries WHERE transaction_id = $1', [txId]);
    console.log('Deleted old entries');
    
    // Add BOTH correct entries
    await pool.query(
      'INSERT INTO entries (transaction_id, account_id, debit, credit, description) VALUES ($1, $2, $3, $4, $5)',
      [txId, bankAccountId, 0, 10, 'Expense paid']
    );
    console.log('Added bank entry: debit=0, credit=10 (decreases balance)');
    
    await pool.query(
      'INSERT INTO entries (transaction_id, account_id, debit, credit, description) VALUES ($1, $2, $3, $4, $5)',
      [txId, expenseAccountId, 10, 0, 'candy for kids']
    );
    console.log('Added expense entry: debit=10, credit=0');
    
    await pool.query('COMMIT');
    console.log('Transaction committed');
    
    // Verify
    const verify = await pool.query(
      `SELECT a.name, e.debit, e.credit 
       FROM entries e
       JOIN accounts a ON e.account_id = a.id
       WHERE e.transaction_id = $1`,
      [txId]
    );
    
    console.log('\nVerified entries:');
    verify.rows.forEach(r => {
      console.log(`  ${r.name}: debit=${r.debit}, credit=${r.credit}`);
    });
    
    const totalDebit = verify.rows.reduce((sum, r) => sum + parseFloat(r.debit), 0);
    const totalCredit = verify.rows.reduce((sum, r) => sum + parseFloat(r.credit), 0);
    console.log(`Total debit: ${totalDebit}, Total credit: ${totalCredit}`);
    
    if (Math.abs(totalDebit - totalCredit) < 0.01) {
      console.log('\n✅ Candy transaction fixed - transaction balances!');
    } else {
      console.log('\n❌ Transaction does not balance!');
    }
  } catch (err) {
    await pool.query('ROLLBACK');
    console.error('Error:', err.message);
  } finally {
    await pool.end();
  }
}

fixCandy();
