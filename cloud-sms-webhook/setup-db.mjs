// ═══════════════════════════════════════════════════════════
// Database Setup Script — Run this ONCE to create the table
// Uses Supabase REST API with service_role or via SQL RPC
// ═══════════════════════════════════════════════════════════

import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

// Set SUPABASE_URL / SUPABASE_ANON_KEY in your environment (see .env.example) — never hardcode real credentials.
const SUPABASE_URL = process.env.SUPABASE_URL;

// We need the service_role key to create tables via RPC
// The anon key won't work for DDL operations
// So we'll try a different approach: use the REST API to check if table exists,
// and if not, guide the user

const ANON_KEY = process.env.SUPABASE_ANON_KEY;

async function main() {
  console.log('🔍 Checking if payments table exists...\n');
  
  const supabase = createClient(SUPABASE_URL, ANON_KEY);
  
  // Try to query the table
  const { data, error } = await supabase.from('payments').select('id').limit(1);
  
  if (error && error.message.includes('does not exist')) {
    console.log('❌ Table "payments" does not exist yet.\n');
    console.log('📋 Please run the following SQL in your Supabase SQL Editor:');
    console.log('   Dashboard → SQL Editor → New query → Paste & Run\n');
    console.log('─'.repeat(60));
    console.log(`
CREATE TABLE IF NOT EXISTS payments (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  amount DECIMAL(10,2) NOT NULL,
  sender_name TEXT DEFAULT 'Unknown',
  transaction_id TEXT,
  sms_timestamp TIMESTAMPTZ,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'collected', 'expired')),
  collected_at TIMESTAMPTZ,
  raw_sms TEXT,
  sender_number TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payments(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_transaction_id ON payments(transaction_id);

ALTER TABLE payments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow anonymous read" ON payments FOR SELECT USING (true);
CREATE POLICY "Allow anonymous insert" ON payments FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow anonymous update" ON payments FOR UPDATE USING (true) WITH CHECK (true);

ALTER PUBLICATION supabase_realtime ADD TABLE payments;
    `);
    console.log('─'.repeat(60));
    console.log('\nURL: https://supabase.com/dashboard/project/YOUR_PROJECT_REF/sql/new\n');
  } else if (error) {
    console.log('⚠️  Error:', error.message);
    console.log('\nThe table might not exist or RLS is blocking. Please run the SQL in the SQL Editor.');
    console.log('URL: https://supabase.com/dashboard/project/YOUR_PROJECT_REF/sql/new\n');
  } else {
    console.log('✅ Table "payments" exists and is accessible!');
    console.log(`   Found ${data.length} rows (showing first row if any)`);
    
    // Test insert
    console.log('\n🧪 Testing insert...');
    const { data: inserted, error: insertErr } = await supabase.from('payments').insert({
      amount: 0.01,
      sender_name: 'TEST_SETUP',
      transaction_id: `test_setup_${Date.now()}`,
      sms_timestamp: new Date().toISOString(),
      status: 'expired',
      raw_sms: 'Test message from setup script',
    }).select().single();
    
    if (insertErr) {
      console.log('⚠️  Insert test failed:', insertErr.message);
      console.log('   Make sure RLS policies allow inserts.');
    } else {
      console.log('✅ Insert works! Test payment ID:', inserted.id);
      // Clean up test record
      await supabase.from('payments').delete().eq('id', inserted.id);
      console.log('🧹 Test record cleaned up.');
    }
    
    console.log('\n🎉 Database is ready! You can now run: npm run dev');
  }
}

main().catch(console.error);
