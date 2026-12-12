// ═══════════════════════════════════════════════════════════
// Cashier Dashboard — Real-time Payment Feed
// ═══════════════════════════════════════════════════════════

import { supabase } from './supabase.js';
import { PAYMENT_EXPIRY_MINUTES } from './config.js';

// ─── State ──────────────────────────────────────────────────
let payments = [];
let soundEnabled = true;

// ─── DOM Elements ───────────────────────────────────────────
const paymentsGrid = document.getElementById('paymentsGrid');
const emptyState = document.getElementById('emptyState');
const statPending = document.getElementById('statPending');
const statCollected = document.getElementById('statCollected');
const statAmount = document.getElementById('statAmount');
const statExpired = document.getElementById('statExpired');
const pendingBadge = document.getElementById('pendingBadge');
const toastContainer = document.getElementById('toastContainer');
const connectionBanner = document.getElementById('connectionBanner');
const soundToggle = document.getElementById('soundToggle');

// ─── Audio Notification ─────────────────────────────────────
// Simple beep using Web Audio API
function playNotificationSound() {
  if (!soundEnabled) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.frequency.setValueAtTime(800, ctx.currentTime);
    oscillator.frequency.setValueAtTime(1000, ctx.currentTime + 0.1);
    oscillator.frequency.setValueAtTime(800, ctx.currentTime + 0.2);
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
    oscillator.start(ctx.currentTime);
    oscillator.stop(ctx.currentTime + 0.4);
  } catch (e) {
    // Audio not supported, ignore
  }
}

// ─── Sound Toggle ───────────────────────────────────────────
soundToggle.addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  soundToggle.textContent = soundEnabled ? '🔔' : '🔕';
  soundToggle.classList.toggle('active', soundEnabled);
});

// ─── Toast Notifications ────────────────────────────────────
function showToast(title, message) {
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerHTML = `
    <span class="toast-icon">💰</span>
    <div class="toast-content">
      <span class="toast-title">${title}</span>
      <span class="toast-message">${message}</span>
    </div>
  `;
  toastContainer.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('toast-out');
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

// ─── Time Formatting ────────────────────────────────────────
function timeAgo(dateStr) {
  const now = new Date();
  const date = new Date(dateStr);
  const diffMs = now - date;
  const diffMin = Math.floor(diffMs / 60000);
  const diffSec = Math.floor((diffMs % 60000) / 1000);

  if (diffMin < 1) return `${diffSec}s ago`;
  if (diffMin < 60) return `${diffMin}m ${diffSec}s ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ${diffMin % 60}m ago`;
}

function getTimeRemaining(dateStr) {
  const created = new Date(dateStr);
  const expiry = new Date(created.getTime() + PAYMENT_EXPIRY_MINUTES * 60000);
  const now = new Date();
  const remainMs = expiry - now;

  if (remainMs <= 0) return { expired: true, text: 'Expired', minutes: 0, seconds: 0 };

  const minutes = Math.floor(remainMs / 60000);
  const seconds = Math.floor((remainMs % 60000) / 1000);
  return {
    expired: false,
    text: `${minutes}m ${seconds}s remaining`,
    minutes,
    seconds,
    urgent: minutes < 5,
  };
}

function formatTime(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  return d.toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
}

function formatAmount(amount) {
  return Number(amount).toLocaleString('en-PK');
}

// ─── Render Payment Card ────────────────────────────────────
function renderPaymentCard(payment, isNew = false) {
  const remaining = getTimeRemaining(payment.created_at);
  const card = document.createElement('div');
  card.className = `payment-card${isNew ? ' new-payment' : ''}`;
  card.id = `payment-${payment.id}`;
  card.dataset.id = payment.id;

  card.innerHTML = `
    <div class="payment-top">
      <div class="payment-amount">
        <span class="currency">Rs.</span>${formatAmount(payment.amount)}
      </div>
      <span class="payment-status status-pending">Pending</span>
    </div>
    <div class="payment-details">
      <div class="payment-detail">
        <span class="detail-icon">👤</span>
        <span class="detail-label">From</span>
        <span class="detail-value">${payment.sender_name || 'Unknown'}</span>
      </div>
      <div class="payment-detail">
        <span class="detail-icon">🕐</span>
        <span class="detail-label">Time</span>
        <span class="detail-value">${formatTime(payment.sms_timestamp || payment.created_at)}</span>
      </div>
      <div class="payment-detail">
        <span class="detail-icon">🔖</span>
        <span class="detail-label">TRX ID</span>
        <span class="detail-value">${payment.transaction_id || '—'}</span>
      </div>
    </div>
    <div class="payment-timer ${remaining.urgent ? 'urgent' : ''}" data-timer="${payment.id}">
      ⏱️ ${remaining.text}
    </div>
    <button class="btn-collect" data-id="${payment.id}" onclick="window.collectPayment('${payment.id}')">
      ✅ COLLECT PAYMENT
    </button>
  `;

  return card;
}

// ─── Render All Pending ─────────────────────────────────────
function renderPayments() {
  const pending = payments.filter(p => p.status === 'pending');

  // Check for expired payments
  const now = new Date();
  pending.forEach(p => {
    const created = new Date(p.created_at);
    const expiryTime = new Date(created.getTime() + PAYMENT_EXPIRY_MINUTES * 60000);
    if (now >= expiryTime && p.status === 'pending') {
      expirePayment(p.id);
    }
  });

  const activePending = payments.filter(p => p.status === 'pending');

  if (activePending.length === 0) {
    paymentsGrid.innerHTML = '';
    paymentsGrid.appendChild(emptyState);
    emptyState.style.display = 'block';
  } else {
    emptyState.style.display = 'none';
    // Only re-render cards that need it
    const existingIds = new Set(
      [...paymentsGrid.querySelectorAll('.payment-card')].map(el => el.dataset.id)
    );
    const newIds = new Set(activePending.map(p => p.id));

    // Remove cards that are no longer pending
    paymentsGrid.querySelectorAll('.payment-card').forEach(el => {
      if (!newIds.has(el.dataset.id)) {
        el.style.animation = 'slideIn 0.3s ease-out reverse';
        setTimeout(() => el.remove(), 300);
      }
    });

    // Add new cards
    activePending.forEach(p => {
      if (!existingIds.has(p.id)) {
        const card = renderPaymentCard(p, true);
        // Insert at the beginning
        if (paymentsGrid.firstChild && paymentsGrid.firstChild !== emptyState) {
          paymentsGrid.insertBefore(card, paymentsGrid.firstChild);
        } else {
          paymentsGrid.innerHTML = '';
          paymentsGrid.appendChild(card);
        }
      }
    });
  }
}

// ─── Update Stats ───────────────────────────────────────────
async function updateStats() {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const pending = payments.filter(p => p.status === 'pending');
  const collectedToday = payments.filter(
    p => p.status === 'collected' && new Date(p.collected_at) >= todayStart
  );
  const expiredToday = payments.filter(
    p => p.status === 'expired' && new Date(p.created_at) >= todayStart
  );
  const totalCollectedAmount = collectedToday.reduce((sum, p) => sum + Number(p.amount), 0);

  statPending.textContent = pending.length;
  statCollected.textContent = collectedToday.length;
  statAmount.innerHTML = `<span class="stat-unit">Rs.</span>${formatAmount(totalCollectedAmount)}`;
  statExpired.textContent = expiredToday.length;
  pendingBadge.textContent = `${pending.length} PENDING`;
}

// ─── Timer Update Loop ─────────────────────────────────────
function updateTimers() {
  const timerElements = document.querySelectorAll('[data-timer]');
  timerElements.forEach(el => {
    const paymentId = el.dataset.timer;
    const payment = payments.find(p => p.id === paymentId);
    if (!payment || payment.status !== 'pending') return;

    const remaining = getTimeRemaining(payment.created_at);
    el.textContent = `⏱️ ${remaining.text}`;
    el.className = `payment-timer ${remaining.urgent ? 'urgent' : ''}`;

    if (remaining.expired) {
      expirePayment(paymentId);
    }
  });
}

// ─── Expire Payment ─────────────────────────────────────────
async function expirePayment(id) {
  const payment = payments.find(p => p.id === id);
  if (!payment || payment.status !== 'pending') return;

  // Update locally first for responsiveness
  payment.status = 'expired';

  // Update in database
  await supabase.from('payments').update({ status: 'expired' }).eq('id', id);

  renderPayments();
  updateStats();
}

// ─── Collect Payment ────────────────────────────────────────
window.collectPayment = async function (id) {
  const btn = document.querySelector(`button[data-id="${id}"]`);
  if (!btn) return;

  // Prevent double-click
  btn.disabled = true;
  btn.classList.add('collecting');
  btn.textContent = '⏳ COLLECTING...';

  const { error } = await supabase
    .from('payments')
    .update({ status: 'collected', collected_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', 'pending'); // Only collect if still pending

  if (error) {
    btn.disabled = false;
    btn.classList.remove('collecting');
    btn.textContent = '✅ COLLECT PAYMENT';
    showToast('Error', 'Failed to collect payment. Try again.');
    return;
  }

  // Update local state
  const payment = payments.find(p => p.id === id);
  if (payment) {
    payment.status = 'collected';
    payment.collected_at = new Date().toISOString();
  }

  // Animate card removal
  const card = document.getElementById(`payment-${id}`);
  if (card) {
    card.style.transition = 'all 0.4s ease';
    card.style.transform = 'scale(0.95) translateY(-10px)';
    card.style.opacity = '0';
    card.style.borderColor = 'var(--status-collected)';
    setTimeout(() => {
      card.remove();
      renderPayments();
      updateStats();
    }, 400);
  }

  showToast('Payment Collected!', `Rs.${formatAmount(payment?.amount)} from ${payment?.sender_name}`);
};

// ─── Load Initial Data ─────────────────────────────────────
async function loadPayments() {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const { data, error } = await supabase
    .from('payments')
    .select('*')
    .gte('created_at', todayStart.toISOString())
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Failed to load payments:', error);
    return;
  }

  payments = data || [];

  // Auto-expire old pending payments
  const now = new Date();
  for (const p of payments) {
    if (p.status === 'pending') {
      const created = new Date(p.created_at);
      const expiryTime = new Date(created.getTime() + PAYMENT_EXPIRY_MINUTES * 60000);
      if (now >= expiryTime) {
        p.status = 'expired';
        supabase.from('payments').update({ status: 'expired' }).eq('id', p.id);
      }
    }
  }

  renderPayments();
  updateStats();
}

// ─── Real-time Subscription ────────────────────────────────
function subscribeToPayments() {
  const channel = supabase
    .channel('payments-realtime')
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'payments' },
      (payload) => {
        console.log('New payment received:', payload.new);
        payments.unshift(payload.new);
        renderPayments();
        updateStats();
        playNotificationSound();
        showToast(
          'New Payment!',
          `Rs.${formatAmount(payload.new.amount)} from ${payload.new.sender_name || 'Unknown'}`
        );
      }
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'payments' },
      (payload) => {
        console.log('Payment updated:', payload.new);
        const idx = payments.findIndex(p => p.id === payload.new.id);
        if (idx !== -1) {
          payments[idx] = payload.new;
        }
        renderPayments();
        updateStats();
      }
    )
    .subscribe((status) => {
      console.log('Realtime status:', status);
      if (status === 'SUBSCRIBED') {
        connectionBanner.classList.remove('visible');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        connectionBanner.classList.add('visible');
      }
    });

  return channel;
}

// ─── Periodic Refresh ───────────────────────────────────────
// Refresh data every 30s as a safety net alongside realtime
setInterval(loadPayments, 30000);

// Update timers every second
setInterval(updateTimers, 1000);

// ─── Initialize ─────────────────────────────────────────────
async function init() {
  await loadPayments();
  subscribeToPayments();
  console.log('🟢 Canteen Dashboard initialized');
}

init();
