# FraudGuard MCP — No-API Easypaisa & JazzCash Anti-Fraud Suite

**End-to-end payment verification & fraud detection for Pakistani mobile wallets (`Easypaisa 3737` / `JazzCash 8558`)** combining an **Android SMS Interceptor**, a **Real-Time Rule-Based Fraud Engine**, a **Supabase Realtime Webhook Pipeline**, and an **Anthropic MCP + FastAPI AI Agent Server**.

---

## Why This Exists (The Engineering Constraint)

Neither Easypaisa nor JazzCash provides an open self-serve merchant verification API for small vendors or campus canteens — leaving cashiers vulnerable to edited screenshots, spoofed sender numbers, and replayed `TID` / `Trx ID` receipts.

**Solution:** Intercept the official carrier SMS (`3737` / `8558`) directly on the merchant's Android device via a native background listener, verify the transaction against a real-time multi-signal fraud engine, and surface live status over SSE, Supabase Realtime, and Model Context Protocol (MCP) tools.

```mermaid
flowchart LR
    SMS["Official Wallet SMS<br/>(3737 / 8558)"] --> AND["Android Forwarder App<br/>(Java SmsReceiver + ForwarderService)"]
    AND -->|Local LAN Webhook| T1["Tier 1: local-fraud-engine/<br/>Express + 5-Rule Fraud Scorer + SSE UI"]
    AND -->|Cloud Edge Function| T2["Tier 2: cloud-sms-webhook/<br/>Supabase Postgres RLS + Vite Cashier Dashboard"]
    AND -->|AI Agent Inspection| T3["Tier 3: src/mcp_fraud_ops/<br/>FastAPI + 4 Anthropic MCP Tools + Pytest"]
```

---

## Architecture & Repository Components

### 1. Python FastAPI & Anthropic MCP Server (`src/mcp_fraud_ops/`, `tests/`)
- Exposes **4 MCP tools** at `/mcp/tools` and `/mcp/call`:
  - `verify_payment_sms` — parses raw SMS text and verifies official shortcode (`3737` / `8558`), `TID` uniqueness, and expected amount.
  - `query_ledger_stats` — returns verified, blocked, and total transaction counters.
  - `check_duplicate_tx` — flags replayed or edited transaction IDs (`TID` / `Trx ID`).
  - `list_flagged_incidents` — lists blocked attempts with reasons and risk scores.
- Includes a lightweight live monitoring view at `GET /` and automated `pytest` coverage.

### 2. Offline-First Local Fraud Engine + Android SMS Forwarder (`local-fraud-engine/`)
Self-contained campus deployment requiring **zero external cloud dependencies**:
- **`sms-forwarder-app/` (Android Java):** Native `BroadcastReceiver` (`SmsReceiver.java`) + foreground `ForwarderService.java` intercepting incoming wallet notifications.
- **`server.mjs`:** Express webhook + JSON ledger + **Server-Sent Events (SSE)** push to live Cashier (`public/index.html`) and Admin (`public/admin.html`) dashboards.
- **5-Rule Fraud Scorer:** Flags missing/auto-generated `TID`s, duplicate `TID` replay, rapid-fire bursts from one sender, abnormal amounts, and same-sender amount mismatches within a tight time window.

### 3. Cloud Supabase Realtime Webhook (`cloud-sms-webhook/`)
Cloud variant backed by **Supabase Postgres (Row Level Security)**, Deno Edge Function (`supabase/functions/sms-webhook/index.ts`), and a **Vite** realtime Cashier & Admin dashboard (`src/cashier.js`, `src/admin.js`).

---

## Quickstart

### Python MCP Server & Tests
```bash
pip install -e ".[dev]"
pytest
uvicorn mcp_fraud_ops.server:app --reload --app-dir src
```

### Local Express + SSE Fraud Engine
```bash
cd local-fraud-engine
npm install
npm start
```

### Cloud Supabase + Vite Dashboard
```bash
cd cloud-sms-webhook
cp .env.example .env
npm install
npm run dev
```

*(Never commit live `.env` credentials; configure secrets via `.env.example` templates.)*
