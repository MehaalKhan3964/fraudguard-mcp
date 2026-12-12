-- ============================================================
-- Easypaisa Canteen Payment Verification System
-- Run this SQL in your Supabase SQL Editor (Dashboard > SQL Editor)
-- ============================================================

-- 1. Create the payments table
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

-- 2. Create index for faster queries
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payments(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_transaction_id ON payments(transaction_id);

-- 3. Enable Row Level Security (but allow all for simplicity)
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;

-- Allow anonymous read access
CREATE POLICY "Allow anonymous read" ON payments
  FOR SELECT USING (true);

-- Allow anonymous insert (for the edge function)
CREATE POLICY "Allow anonymous insert" ON payments
  FOR INSERT WITH CHECK (true);

-- Allow anonymous update (for collecting payments)
CREATE POLICY "Allow anonymous update" ON payments
  FOR UPDATE USING (true) WITH CHECK (true);

-- 4. Enable Realtime for this table
ALTER PUBLICATION supabase_realtime ADD TABLE payments;

-- 5. Function to auto-expire old payments (called by cron or frontend)
CREATE OR REPLACE FUNCTION expire_old_payments()
RETURNS void AS $$
BEGIN
  UPDATE payments
  SET status = 'expired'
  WHERE status = 'pending'
    AND created_at < NOW() - INTERVAL '30 minutes';
END;
$$ LANGUAGE plpgsql;
