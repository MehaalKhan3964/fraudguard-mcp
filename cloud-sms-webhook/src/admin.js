// ═══════════════════════════════════════════════════════════
// Admin Panel — Full Payment History
// ═══════════════════════════════════════════════════════════

import { supabase } from './supabase.js';

// ─── State ──────────────────────────────────────────────────
let allPayments = [];
let currentFilter = 'all';
let searchQuery = '';

// ─── DOM Elements ───────────────────────────────────────────
const tableBody = document.getElementById('tableBody');
const emptyState = document.getElementById('emptyState');
const tableContainer = document.querySelector('.table-container');
const statTotal = document.getElementById('statTotal');
const statCollected = document.getElementById('statCollected');
const statPending = document.getElementById('statPending');
const statExpired = document.getElementById('statExpired');
const statAmount = document.getElementById('statAmount');
const searchInput = document.getElementById('searchInput');
const filterBtns = document.querySelectorAll('.filter-btn');

// ─── Time Formatting ────────────────────────────────────────
function formatDateTime(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();

  const time = d.toLocaleTimeString('en-PK', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  if (isToday) return `Today ${time}`;

  const date = d.toLocaleDateString('en-PK', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  return `${date} ${time}`;
}

function formatAmount(amount) {
  return Number(amount).toLocaleString('en-PK');
}

// ─── Status Badge HTML ──────────────────────────────────────
function statusBadge(status) {
  const labels = {
    pending: '⏳ Pending',
    collected: '✅ Collected',
    expired: '❌ Expired',
  };
  return `<span class="table-status status-${status}">${labels[status] || status}</span>`;
}

// ─── Render Table ───────────────────────────────────────────
function renderTable() {
  let filtered = [...allPayments];

  // Apply status filter
  if (currentFilter !== 'all') {
    filtered = filtered.filter(p => p.status === currentFilter);
  }

  // Apply search
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    filtered = filtered.filter(p =>
      (p.sender_name || '').toLowerCase().includes(q) ||
      (p.transaction_id || '').toLowerCase().includes(q) ||
      String(p.amount).includes(q)
    );
  }

  if (filtered.length === 0) {
    tableContainer.style.display = 'none';
    emptyState.style.display = 'block';
  } else {
    tableContainer.style.display = 'block';
    emptyState.style.display = 'none';

    tableBody.innerHTML = filtered.map(p => `
      <tr>
        <td>${formatDateTime(p.sms_timestamp || p.created_at)}</td>
        <td><span class="table-amount">Rs. ${formatAmount(p.amount)}</span></td>
        <td>${p.sender_name || 'Unknown'}</td>
        <td><span class="table-trx">${p.transaction_id || '—'}</span></td>
        <td>${statusBadge(p.status)}</td>
        <td>${p.status === 'collected' ? formatDateTime(p.collected_at) : '—'}</td>
      </tr>
    `).join('');
  }
}

// ─── Update Stats ───────────────────────────────────────────
function updateStats() {
  const total = allPayments.length;
  const collected = allPayments.filter(p => p.status === 'collected');
  const pending = allPayments.filter(p => p.status === 'pending');
  const expired = allPayments.filter(p => p.status === 'expired');
  const totalAmount = collected.reduce((sum, p) => sum + Number(p.amount), 0);

  statTotal.textContent = total;
  statCollected.textContent = collected.length;
  statPending.textContent = pending.length;
  statExpired.textContent = expired.length;
  statAmount.innerHTML = `<span class="stat-unit">Rs.</span>${formatAmount(totalAmount)}`;
}

// ─── Filter Buttons ─────────────────────────────────────────
filterBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    filterBtns.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentFilter = btn.dataset.filter;
    renderTable();
  });
});

// ─── Search ─────────────────────────────────────────────────
searchInput.addEventListener('input', (e) => {
  searchQuery = e.target.value.trim();
  renderTable();
});

// ─── Load Data ──────────────────────────────────────────────
async function loadAllPayments() {
  const { data, error } = await supabase
    .from('payments')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(500);

  if (error) {
    console.error('Failed to load payments:', error);
    return;
  }

  allPayments = data || [];
  renderTable();
  updateStats();
}

// ─── Realtime Updates ───────────────────────────────────────
function subscribeToChanges() {
  supabase
    .channel('admin-realtime')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'payments' },
      (payload) => {
        if (payload.eventType === 'INSERT') {
          allPayments.unshift(payload.new);
        } else if (payload.eventType === 'UPDATE') {
          const idx = allPayments.findIndex(p => p.id === payload.new.id);
          if (idx !== -1) allPayments[idx] = payload.new;
        }
        renderTable();
        updateStats();
      }
    )
    .subscribe();
}

// ─── Periodic Refresh ───────────────────────────────────────
setInterval(loadAllPayments, 60000);

// ─── Initialize ─────────────────────────────────────────────
async function init() {
  await loadAllPayments();
  subscribeToChanges();
  console.log('🟢 Admin Panel initialized');
}

init();
