const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: false });

async function fixActorIds() {
  console.log('Fixing transaction actor_ids...');
  
  // Jolene's correct user ID
  const joleneId = 'c0801e68-4575-49ab-af6b-dc051a7c76e9';
  
  // The bot's actor_id (wrong user)
  const botActorId = '9b0759ab-dd82-4898-8352-60a6e1a2e8c6';
  
  try {
    // Get transactions that need fixing
    const result = await pool.query(
      'SELECT id, description FROM transactions WHERE actor_id = $1',
      [botActorId]
    );
    
    if (result.rows.length === 0) {
      console.log('No transactions to fix');
      await pool.end();
      return;
    }
    
    console.log(`Found ${result.rows.length} transactions to fix`);
    
    // Update all to use Jolene's correct actor_id
    await pool.query(
      'UPDATE transactions SET actor_id = $1 WHERE actor_id = $2',
      [joleneId, botActorId]
    );
    
    console.log('✅ Updated all transactions to use Jolene\'s correct account!');
    
    // Verify
    const verify = await pool.query(
      'SELECT COUNT(*) as count FROM transactions WHERE actor_id = $1',
      [joleneId]
    );
    console.log(`Jolene now has ${verify.rows[0].count} transactions`);
    
  } catch (err) {
    console.error('Error:', err.message);
  } finally {
    await pool.end();
  }
}

fixActorIds();
