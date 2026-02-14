# FinTrack Operating Contract

## Purpose
This document captures the non-negotiable design decisions for FinTrack, a two‑user, family‑grade accounting system. It exists to prevent revisiting settled choices and to guide all future work.

## Non‑Negotiables

### 1. Users & Access
- **Exactly two users:** You and Jolene, each with separate credentials.
- **No Plaid:** All imports are manual via CSV/OFX/QFX files.
- **No AI auto‑posting:** AI suggestions may be presented, but only deterministic rules you create can post entries directly. Everything else goes to review.

### 2. Ledger & Data Model
- **Double‑entry everywhere** at the API/database level. The UI may simplify presentation, but the backend always submits balanced entries (debits = credits).
- **Ledger is the source of truth.** The UI, Telegram bot, n8n imports, and charts are merely tooling that reads from or writes to the ledger.
- **Idempotent imports:** Each imported transaction carries an `external_id` (bank‑provided or deterministic hash). Duplicates are safely ignored.
- **Audit log:** Append‑only log of inserts/updates/deletes on key tables, recording actor type (user / api_key / telegram / system).

### 3. Architecture & Deployment
- **Docker Compose stack** with:
  - Reverse proxy (Caddy) as the only public ingress.
  - Frontend (PWA) served by Nginx.
  - Backend API (Node.js/Express).
  - PostgreSQL database.
  - n8n (internal; protected by Docker network).
  - Scheduled backup job + backup‑manifest tracking.
- **Security posture:**
  - Backend and Postgres are **not exposed publicly** (internal Docker network only).
  - Auth: JWT + session table (revocation supported).
  - API keys for automation (n8n) with rate limits and optional IP allowlist.
- **Failure modes to prevent:**
  1. Backend accidentally public (common VPS mistake).
  2. Backups exist but restores fail (do restore tests, not just dumps).
  3. n8n has god‑mode access with no key discipline (use scoped API keys).

### 4. Operations
- **Imports land into “Uncategorized / Suspense”** by default, then triaged; categorization is never forced up‑front.
- **Telegram bot** is the primary mobile interface for review and quick entry. It responds only to allowed Telegram user IDs.
- **n8n automations** handle scheduled routines (weekly bank import, daily “needs‑review” reminder, monthly close kickoff). All n8n workflows must use scoped API keys.
- **Monthly close** is blocked if any transactions are unreviewed. It opens reconciliation sessions, generates a monthly report snapshot, triggers a labeled backup, and logs it in the backup manifest.

### 5. AI Layer (Post‑Stability)
- **AI is a suggestion engine, never a direct writer.**
- **Safe order of introduction:**
  1. Rule engine (deterministic, high value).
  2. Similarity matching (previously categorized transactions).
  3. AI suggestions table (never direct writes).
  4. Anomaly detection (statistical first, AI contextual second).
  5. Natural‑language queries (transparent SQL/logging).
  6. Monthly narrative insights (optional, budget‑capped).
- **Hard guardrails:**
  - Store: model used, cost estimate, confidence, and whether user accepted/rejected.
  - Daily/monthly AI budget caps → fallback to rules‑only.

## Decision Log
*When a new decision is made, append it here with date and context.*

- **2026‑02‑02**: Initial contract created based on the specification provided by the user.
