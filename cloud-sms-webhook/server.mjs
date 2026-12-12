// ═══════════════════════════════════════════════════════════
// SMS Webhook Server — Receives SMS from SMS Forwarder app
// Parses Easypaisa/JazzCash SMS and inserts into Supabase
// ═══════════════════════════════════════════════════════════

import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createClient } from '@supabase/supabase-js';

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ─── Supabase Client ────────────────────────────────────────
// Set SUPABASE_URL / SUPABASE_ANON_KEY in your environment (see .env.example) — never hardcode real credentials.
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ─── SMS Parser ─────────────────────────────────────────────
function parseEasypaisaSMS(text) {
  const sms = text.replace(/\s+/g, ' ').trim();

  // ── Pattern 1: Easypaisa received ──
  // "Dear Jane Doe , You have received Rs.1 in your Easypaisa account ***********0000
  //  from JOHN SMITH PK**TESTBANK****0000 via Raast Payment on 01-01-2026 at 12:00:00.
  //  Trx ID: 00000000000"
  let match = sms.match(
    /You have received Rs\.?\s*([0-9,]+\.?\d*)\s.*?from\s+(.+?)\s+(?:PK|via|on\s+\d).*?on\s+(\d{2}-\d{2}-\d{4})\s+at\s+(\d{2}:\d{2}:\d{2}).*?Tr(?:x|ans(?:action)?)\s*ID[:\s]*(\d+)/i
  );
  if (match) {
    const [, amountStr, sender, date, time, trxId] = match;
    const [dd, mm, yyyy] = date.split('-');
    return {
      amount: parseFloat(amountStr.replace(/,/g, '')),
      sender_name: sender.trim(),
      transaction_id: trxId.trim(),
      sms_timestamp: `${yyyy}-${mm}-${dd}T${time}+05:00`,
    };
  }

  // ── Pattern 2: Easypaisa received (simpler) ──
  match = sms.match(
    /You have received Rs\.?\s*([0-9,]+\.?\d*)\s+from\s+(.+?)\s+in\s+your.*?(?:Txn|Trx|Trans(?:action)?)\s*ID[:\s]*(\d+)/i
  );
  if (match) {
    const [, amountStr, sender, trxId] = match;
    return {
      amount: parseFloat(amountStr.replace(/,/g, '')),
      sender_name: sender.trim(),
      transaction_id: trxId.trim(),
      sms_timestamp: null,
    };
  }

  // ── Pattern 3: Easypaisa credit ──
  match = sms.match(
    /Rs\.?\s*([0-9,]+\.?\d*)\s+has been credited.*?(?:from\s+(.+?)\s+(?:via|on|$))?.*?(?:Tr(?:x|ans(?:action)?)\s*ID[:\s]*(\d+))?/i
  );
  if (match && match[1]) {
    const [, amountStr, sender, trxId] = match;
    return {
      amount: parseFloat(amountStr.replace(/,/g, '')),
      sender_name: sender?.trim() || 'Unknown',
      transaction_id: trxId?.trim() || `auto_${Date.now()}`,
      sms_timestamp: null,
    };
  }

  // ── Pattern 4: JazzCash sent confirmation ──
  // "Dear JOHN SMITH, an amount of Rs. 1 has been successfully sent to Jane Doe
  //  of IBAN No: ****0000 on 2026-01-01 at 12:00:00. TID:00000000000 via RAAST"
  match = sms.match(
    /an amount of Rs\.?\s*([0-9,]+\.?\d*)\s+has been successfully sent to\s+(.+?)\s+of.*?on\s+(\d{4}-\d{2}-\d{2})\s+at\s+(\d{2}:\d{2}:\d{2}).*?TID[:\s]*(\d+)/i
  );
  if (match) {
    const [, amountStr, _recipient, date, time, tid] = match;
    const senderMatch = sms.match(/Dear\s+(.+?)\s*,/i);
    return {
      amount: parseFloat(amountStr.replace(/,/g, '')),
      sender_name: senderMatch ? senderMatch[1].trim() : 'Unknown',
      transaction_id: tid.trim(),
      sms_timestamp: `${date}T${time}+05:00`,
    };
  }

  // ── Pattern 5: Generic Rs. fallback ──
  const amountMatch = sms.match(/Rs\.?\s*([0-9,]+\.?\d*)/i);
  if (amountMatch) {
    const trxMatch = sms.match(/(?:TID|Trx\s*ID|Txn\s*ID|Trans(?:action)?\s*ID)[:\s]*(\d+)/i);
    const fromMatch = sms.match(/from\s+([A-Z][A-Z\s]+?)(?:\s+PK|\s+via|\s+on|\s+\d)/i);
    const dearMatch = sms.match(/Dear\s+(.+?)\s*,/i);
    return {
      amount: parseFloat(amountMatch[1].replace(/,/g, '')),
      sender_name: fromMatch?.[1]?.trim() || dearMatch?.[1]?.trim() || 'Unknown',
      transaction_id: trxMatch?.[1]?.trim() || `auto_${Date.now()}`,
      sms_timestamp: null,
    };
  }

  return null;
}

// ─── Webhook Endpoint ───────────────────────────────────────
app.post('/webhook/sms', async (req, res) => {
  try {
    const body = req.body;
    console.log('\n📨 Received SMS webhook:', JSON.stringify(body, null, 2));

    // SMS Forwarder sends various field names
    const smsText = body.message || body.text || body.body || body.smsBody || body.msg || '';
    const senderNumber = body.from || body.sender || body.phoneNumber || body.number || '';

    if (!smsText) {
      console.log('⚠️  No SMS text in request body');
      return res.status(400).json({ error: 'No SMS text found' });
    }

    // Parse the SMS
    const parsed = parseEasypaisaSMS(smsText);

    if (!parsed) {
      console.log('⚠️  Could not parse as payment SMS');
      return res.json({ status: 'ignored', reason: 'Not a recognized payment SMS' });
    }

    console.log('✅ Parsed payment:', parsed);

    // Check for duplicates
    if (parsed.transaction_id && !parsed.transaction_id.startsWith('auto_')) {
      const { data: existing } = await supabase
        .from('payments')
        .select('id')
        .eq('transaction_id', parsed.transaction_id)
        .maybeSingle();

      if (existing) {
        console.log('⚠️  Duplicate transaction:', parsed.transaction_id);
        return res.json({ status: 'duplicate', message: 'Transaction already recorded' });
      }
    }

    // Insert into database
    const { data, error } = await supabase.from('payments').insert({
      amount: parsed.amount,
      sender_name: parsed.sender_name,
      transaction_id: parsed.transaction_id,
      sms_timestamp: parsed.sms_timestamp || new Date().toISOString(),
      status: 'pending',
      raw_sms: smsText,
      sender_number: senderNumber,
    }).select().single();

    if (error) {
      console.error('❌ Database error:', error);
      return res.status(500).json({ error: 'Failed to save', details: error.message });
    }

    console.log('💰 Payment saved! ID:', data.id, '| Rs.', parsed.amount, 'from', parsed.sender_name);

    return res.json({
      status: 'success',
      payment: {
        id: data.id,
        amount: parsed.amount,
        sender: parsed.sender_name,
        transaction_id: parsed.transaction_id,
      },
    });
  } catch (err) {
    console.error('❌ Webhook error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── Health Check ───────────────────────────────────────────
app.get('/webhook/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ─── Start Server ───────────────────────────────────────────
const PORT = process.env.WEBHOOK_PORT || 4000;
app.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('═══════════════════════════════════════════════════');
  console.log('  📡 SMS Webhook Server Running');
  console.log('═══════════════════════════════════════════════════');
  console.log(`  Local:   http://localhost:${PORT}/webhook/sms`);
  console.log(`  Network: http://<YOUR_IP>:${PORT}/webhook/sms`);
  console.log('');
  console.log('  Paste this URL into SMS Forwarder app:');
  console.log(`  http://<PHONE_IP_OR_NGROK>:${PORT}/webhook/sms`);
  console.log('═══════════════════════════════════════════════════');
  console.log('');
  console.log('  Waiting for incoming SMS...');
  console.log('');
});
