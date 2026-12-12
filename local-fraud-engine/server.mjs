// ═══════════════════════════════════════════════════════════
// AI Lab Fraud Detection — Canteen Payment Verification Server
// 100% Local • Express + JSON • SSE Real-time • Fraud Engine
// ═══════════════════════════════════════════════════════════

import express from 'express';
import cors from 'cors';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files from /public
app.use(express.static(join(__dirname, 'public')));

// ─── Configuration ──────────────────────────────────────────
const DB_PATH = join(__dirname, 'payments.json');
const PAYMENT_EXPIRY_MINUTES = 30;
const FRAUD_RULES = {
  RAPID_FIRE_WINDOW_MS: 2 * 60 * 1000,   // 2 minutes
  RAPID_FIRE_MAX: 3,                       // max 3 payments in window
  SUSPICIOUS_MIN_AMOUNT: 5000,             // flag amounts above this
  DUPLICATE_SENDER_WINDOW_MS: 5 * 60 * 1000, // 5 min window for same sender
};

// ─── Local JSON Database ────────────────────────────────────
function loadDB() {
  if (!existsSync(DB_PATH)) {
    writeFileSync(DB_PATH, JSON.stringify([], null, 2));
    return [];
  }
  try {
    return JSON.parse(readFileSync(DB_PATH, 'utf-8'));
  } catch {
    return [];
  }
}

function saveDB(data) {
  writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
}

// ─── Auto-expire old pending payments ───────────────────────
function expireOldPayments() {
  const payments = loadDB();
  const now = new Date();
  let changed = false;

  for (const p of payments) {
    if (p.status === 'pending') {
      const created = new Date(p.created_at);
      const expiryTime = new Date(created.getTime() + PAYMENT_EXPIRY_MINUTES * 60000);
      if (now >= expiryTime) {
        p.status = 'expired';
        changed = true;
      }
    }
  }

  if (changed) saveDB(payments);
  return payments;
}

// ─── Fraud Detection Engine ─────────────────────────────────
function analyzeRisk(payment, existingPayments) {
  const flags = [];
  let riskScore = 0;

  // Rule 1: Auto-generated Transaction IDs (possible fake/screenshot)
  if (payment.transaction_id && payment.transaction_id.startsWith('auto_')) {
    flags.push('No valid transaction ID — possible fake SMS');
    riskScore += 30;
  }

  // Rule 2: Duplicate Transaction ID
  if (payment.transaction_id && !payment.transaction_id.startsWith('auto_') && !payment.transaction_id.startsWith('test_')) {
    const duplicate = existingPayments.find(p => p.transaction_id === payment.transaction_id);
    if (duplicate) {
      flags.push(`Duplicate TRX ID found (matched payment from ${duplicate.sender_name})`);
      riskScore += 80;
    }
  }

  // Rule 3: Rapid-fire payments from same sender
  const now = new Date();
  const recentFromSender = existingPayments.filter(p => {
    const senderMatch = p.sender_name?.toLowerCase() === payment.sender_name?.toLowerCase();
    const timeMatch = (now - new Date(p.created_at)) < FRAUD_RULES.RAPID_FIRE_WINDOW_MS;
    return senderMatch && timeMatch;
  });
  if (recentFromSender.length >= FRAUD_RULES.RAPID_FIRE_MAX) {
    flags.push(`Rapid-fire: ${recentFromSender.length} payments from "${payment.sender_name}" in ${FRAUD_RULES.RAPID_FIRE_WINDOW_MS / 60000}min`);
    riskScore += 40;
  }

  // Rule 4: Suspiciously high amount
  if (payment.amount >= FRAUD_RULES.SUSPICIOUS_MIN_AMOUNT) {
    flags.push(`Unusually high amount: Rs.${payment.amount}`);
    riskScore += 20;
  }

  // Rule 5: Same sender different amount in quick succession
  const recentSameSender = existingPayments.filter(p => {
    const senderMatch = p.sender_name?.toLowerCase() === payment.sender_name?.toLowerCase();
    const timeMatch = (now - new Date(p.created_at)) < FRAUD_RULES.DUPLICATE_SENDER_WINDOW_MS;
    const diffAmount = Number(p.amount) !== Number(payment.amount);
    return senderMatch && timeMatch && diffAmount;
  });
  if (recentSameSender.length > 0) {
    flags.push(`Multiple different amounts from "${payment.sender_name}" within ${FRAUD_RULES.DUPLICATE_SENDER_WINDOW_MS / 60000}min`);
    riskScore += 15;
  }

  // Rule 6: Unknown sender
  if (!payment.sender_name || payment.sender_name === 'Unknown') {
    flags.push('Sender name unknown — could not parse from SMS');
    riskScore += 10;
  }

  // Rule 7: Very small amounts (potential testing/probing)
  if (payment.amount > 0 && payment.amount < 5) {
    flags.push('Micro-payment detected — possible probe/test');
    riskScore += 15;
  }

  // Calculate risk level
  let riskLevel = 'low';
  if (riskScore >= 60) riskLevel = 'high';
  else if (riskScore >= 25) riskLevel = 'medium';

  return {
    risk_score: Math.min(riskScore, 100),
    risk_level: riskLevel,
    flags,
    flagged: riskScore >= 25,
  };
}

// ─── SSE (Server-Sent Events) for Real-time Push ────────────
const sseClients = new Set();

function broadcastSSE(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    client.write(msg);
  }
}

app.get('/api/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });

  // Heartbeat every 15s
  const heartbeat = setInterval(() => {
    res.write(': heartbeat\n\n');
  }, 15000);

  sseClients.add(res);
  console.log(`📡 Dashboard connected (${sseClients.size} active)`);

  // Send initial data
  const payments = expireOldPayments();
  res.write(`event: init\ndata: ${JSON.stringify(payments)}\n\n`);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
    console.log(`📡 Dashboard disconnected (${sseClients.size} active)`);
  });
});

// ─── SMS Parser ─────────────────────────────────────────────
function parseSMS(text) {
  const sms = text.replace(/\s+/g, ' ').trim();

  // ── Pattern 1: Easypaisa received (full format) ──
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
      source: 'easypaisa',
    };
  }

  // ── Pattern 2: JazzCash sent confirmation ──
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
      source: 'jazzcash',
    };
  }

  // ── Pattern 3: Easypaisa received (simpler) ──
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
      source: 'easypaisa',
    };
  }

  // ── Pattern 4: Easypaisa credit ──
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
      source: 'easypaisa',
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
      source: 'generic',
    };
  }

  return null;
}

// ─── API: Receive SMS (webhook for SMS Forwarder) ───────────
app.post('/webhook/sms', (req, res) => {
  try {
    const body = req.body;
    console.log('\n📨 Received SMS:', JSON.stringify(body, null, 2));

    const smsText = body.message || body.text || body.body || body.smsBody || body.msg || '';
    const senderNumber = body.from || body.sender || body.phoneNumber || body.number || '';

    if (!smsText) {
      console.log('⚠️  No SMS text in request');
      return res.status(400).json({ error: 'No SMS text found' });
    }

    const parsed = parseSMS(smsText);

    if (!parsed) {
      console.log('⚠️  Not a payment SMS');
      return res.json({ status: 'ignored', reason: 'Not a recognized payment SMS' });
    }

    console.log('✅ Parsed:', parsed);

    const payments = loadDB();

    // Run fraud detection
    const riskAnalysis = analyzeRisk(parsed, payments);
    console.log('🔍 Risk:', riskAnalysis);

    // Block if duplicate TRX ID (hard block)
    if (parsed.transaction_id && !parsed.transaction_id.startsWith('auto_') && !parsed.transaction_id.startsWith('test_')) {
      const existing = payments.find(p => p.transaction_id === parsed.transaction_id);
      if (existing) {
        console.log('🚫 BLOCKED — Duplicate TRX:', parsed.transaction_id);
        return res.json({ status: 'duplicate', message: 'Transaction already recorded' });
      }
    }

    // Create payment record
    const payment = {
      id: randomUUID(),
      amount: parsed.amount,
      sender_name: parsed.sender_name,
      transaction_id: parsed.transaction_id,
      sms_timestamp: parsed.sms_timestamp || new Date().toISOString(),
      source: parsed.source,
      status: riskAnalysis.risk_level === 'high' ? 'flagged' : 'pending',
      risk_score: riskAnalysis.risk_score,
      risk_level: riskAnalysis.risk_level,
      risk_flags: riskAnalysis.flags,
      flagged: riskAnalysis.flagged,
      collected_at: null,
      raw_sms: smsText,
      sender_number: senderNumber,
      created_at: new Date().toISOString(),
    };

    payments.unshift(payment);
    saveDB(payments);

    const riskEmoji = riskAnalysis.risk_level === 'high' ? '🚨' : riskAnalysis.risk_level === 'medium' ? '⚠️' : '✅';
    console.log(`💰 Saved! ${riskEmoji} Rs.${payment.amount} from ${payment.sender_name} [Risk: ${riskAnalysis.risk_level}]`);

    // Broadcast to all dashboards
    broadcastSSE('new_payment', payment);

    return res.json({ status: 'success', payment });
  } catch (err) {
    console.error('❌ Error:', err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// ─── API: Get all payments ──────────────────────────────────
app.get('/api/payments', (req, res) => {
  const payments = expireOldPayments();
  res.json(payments);
});

// ─── API: Collect a payment ─────────────────────────────────
app.post('/api/collect/:id', (req, res) => {
  const payments = loadDB();
  const payment = payments.find(p => p.id === req.params.id);

  if (!payment) {
    return res.status(404).json({ error: 'Payment not found' });
  }
  if (payment.status !== 'pending' && payment.status !== 'flagged') {
    return res.status(400).json({ error: `Payment already ${payment.status}` });
  }

  payment.status = 'collected';
  payment.collected_at = new Date().toISOString();
  saveDB(payments);

  console.log('✅ Collected! Rs.', payment.amount, 'from', payment.sender_name);
  broadcastSSE('payment_updated', payment);

  return res.json({ status: 'collected', payment });
});

// ─── API: Flag/unflag a payment ─────────────────────────────
app.post('/api/flag/:id', (req, res) => {
  const payments = loadDB();
  const payment = payments.find(p => p.id === req.params.id);

  if (!payment) {
    return res.status(404).json({ error: 'Payment not found' });
  }

  if (payment.status === 'flagged') {
    payment.status = 'pending';
    payment.flagged = false;
  } else if (payment.status === 'pending') {
    payment.status = 'flagged';
    payment.flagged = true;
  }

  saveDB(payments);
  broadcastSSE('payment_updated', payment);

  return res.json({ status: payment.status, payment });
});

// ─── API: Reject a flagged payment ──────────────────────────
app.post('/api/reject/:id', (req, res) => {
  const payments = loadDB();
  const payment = payments.find(p => p.id === req.params.id);

  if (!payment) {
    return res.status(404).json({ error: 'Payment not found' });
  }

  payment.status = 'rejected';
  saveDB(payments);
  broadcastSSE('payment_updated', payment);

  console.log('🚫 Rejected! Rs.', payment.amount, 'from', payment.sender_name);
  return res.json({ status: 'rejected', payment });
});

// ─── API: Analytics ─────────────────────────────────────────
app.get('/api/analytics', (req, res) => {
  const payments = loadDB();
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const today = payments.filter(p => new Date(p.created_at) >= todayStart);
  const collected = payments.filter(p => p.status === 'collected');
  const collectedToday = today.filter(p => p.status === 'collected');
  const flagged = payments.filter(p => p.flagged || p.status === 'flagged');
  const rejected = payments.filter(p => p.status === 'rejected');

  const totalRevenue = collected.reduce((s, p) => s + Number(p.amount), 0);
  const todayRevenue = collectedToday.reduce((s, p) => s + Number(p.amount), 0);

  // Risk distribution
  const riskDist = { low: 0, medium: 0, high: 0 };
  payments.forEach(p => {
    if (p.risk_level) riskDist[p.risk_level]++;
  });

  // Top senders
  const senderMap = {};
  payments.forEach(p => {
    const name = p.sender_name || 'Unknown';
    if (!senderMap[name]) senderMap[name] = { count: 0, total: 0 };
    senderMap[name].count++;
    senderMap[name].total += Number(p.amount);
  });
  const topSenders = Object.entries(senderMap)
    .map(([name, data]) => ({ name, ...data }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  res.json({
    total: payments.length,
    today: today.length,
    collected: collected.length,
    collectedToday: collectedToday.length,
    pending: payments.filter(p => p.status === 'pending').length,
    flagged: flagged.length,
    rejected: rejected.length,
    expired: payments.filter(p => p.status === 'expired').length,
    totalRevenue,
    todayRevenue,
    riskDistribution: riskDist,
    topSenders,
    fraudRate: payments.length > 0 ? ((flagged.length / payments.length) * 100).toFixed(1) : '0.0',
  });
});

// ─── API: Test payment ──────────────────────────────────────
app.post('/api/test-payment', (req, res) => {
  const { amount, sender_name } = req.body;
  const names = ['ALI AHMED', 'FATIMA KHAN', 'BILAL SHAH', 'AYESHA MALIK', 'USMAN TARIQ', 'ZARA HASSAN', 'HAMZA RAUF', 'SARA NOOR'];
  const amounts = [50, 100, 150, 200, 250, 300, 350, 500, 750, 1000];

  const testPayment = {
    amount: amount || amounts[Math.floor(Math.random() * amounts.length)],
    sender_name: sender_name || names[Math.floor(Math.random() * names.length)],
    transaction_id: `test_${Date.now()}`,
    sms_timestamp: new Date().toISOString(),
    source: 'manual_test',
  };

  const payments = loadDB();
  const riskAnalysis = analyzeRisk(testPayment, payments);

  const payment = {
    id: randomUUID(),
    ...testPayment,
    status: 'pending',
    risk_score: riskAnalysis.risk_score,
    risk_level: riskAnalysis.risk_level,
    risk_flags: riskAnalysis.flags,
    flagged: riskAnalysis.flagged,
    collected_at: null,
    raw_sms: 'Manual test payment',
    sender_number: '03001234567',
    created_at: new Date().toISOString(),
  };

  payments.unshift(payment);
  saveDB(payments);

  broadcastSSE('new_payment', payment);
  console.log('🧪 Test payment: Rs.', payment.amount, 'from', payment.sender_name);
  return res.json({ status: 'success', payment });
});

// ─── API: Clear all ─────────────────────────────────────────
app.post('/api/clear', (req, res) => {
  saveDB([]);
  broadcastSSE('init', []);
  console.log('🧹 All payments cleared');
  return res.json({ status: 'cleared' });
});

// ─── Health Check ───────────────────────────────────────────
app.get('/webhook/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), clients: sseClients.size });
});

// ─── Auto-expire check every 30s ────────────────────────────
setInterval(() => {
  const before = loadDB();
  const beforeExpired = before.filter(p => p.status === 'expired').length;
  const after = expireOldPayments();
  const afterExpired = after.filter(p => p.status === 'expired').length;
  if (afterExpired > beforeExpired) {
    broadcastSSE('init', after);
  }
}, 30000);

// ─── Start Server ───────────────────────────────────────────
const PORT = process.env.PORT || 4000;
app.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('═══════════════════════════════════════════════════');
  console.log('  🛡️  AI Lab Fraud Detection System');
  console.log('  💳 Canteen Payment Verification Server');
  console.log('  📦 100% LOCAL — No cloud dependencies');
  console.log('═══════════════════════════════════════════════════');
  console.log(`  Dashboard:  http://localhost:${PORT}`);
  console.log(`  Admin:      http://localhost:${PORT}/admin.html`);
  console.log(`  Webhook:    http://localhost:${PORT}/webhook/sms`);
  console.log(`  Analytics:  http://localhost:${PORT}/api/analytics`);
  console.log('═══════════════════════════════════════════════════');
  console.log('');
  console.log('  📱 SMS Forwarder webhook URL:');
  console.log(`     http://<YOUR_IP>:${PORT}/webhook/sms`);
  console.log('');
  console.log('  🧪 Quick test:');
  console.log(`     curl -X POST http://localhost:${PORT}/api/test-payment`);
  console.log('');
  console.log('  Waiting for payments...');
  console.log('');
});
