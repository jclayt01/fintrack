# FinTrack Feature Roadmap

> **Philosophy**: Small, non-breaking increments. Each chunk ships standalone value. No "big bang" refactors.

---

## Current State (v1.0)
- ✅ Double-entry accounting (PostgreSQL)
- ✅ User accounts with JWT auth
- ✅ Basic categories
- ✅ Telegram bot for transaction input
- ✅ Web frontend (PWA)
- ✅ Source tracking ("via Telegram")

---

## Phase 1: Foundation Layer
*Goal: Make existing data smarter without changing schema*

### 1.1 Recurring Detection ⭐ FIRST
**Value**: See subscriptions, bills, income patterns automatically  
**Scope**: Analysis only—no schema changes  
**Chunks**:
1. [ ] Recurring pattern detector (same merchant + similar amount + regular interval)
2. [ ] Mark transactions as `is_recurring` (soft flag, reversible)
3. [ ] `/subscriptions` command in bot
4. [ ] Web view: recurring transactions list
5. [ ] Detect frequency: weekly / biweekly / monthly / annual

**Dependencies**: None  
**Breaking changes**: None  

---

### 1.2 Merchant Normalization
**Value**: "WALMART #1234 MAULDIN SC" → "Walmart"  
**Scope**: Add `normalized_merchant` column, populate via rules  
**Chunks**:
1. [ ] Add `merchant_normalized` column (nullable, non-breaking)
2. [ ] Basic cleaning rules (strip numbers, locations, transaction codes)
3. [ ] Common merchant mappings (configurable JSON/DB table)
4. [ ] Backfill existing transactions
5. [ ] Bot shows normalized name in confirmations

**Dependencies**: None  
**Breaking changes**: None (new column is additive)

---

### 1.3 Auto-Categorization Rules
**Value**: "Spent $50 at Walmart" → auto-tagged as Groceries  
**Scope**: Rule engine for merchant → category mapping  
**Chunks**:
1. [ ] `category_rules` table (merchant pattern → category)
2. [ ] Apply rules on transaction create
3. [ ] `/rules` command to add/list rules via bot
4. [ ] "Learn" from manual categorizations (suggest rules)
5. [ ] Web UI for rule management

**Dependencies**: 1.2 (better with normalized merchants)  
**Breaking changes**: None

---

### 1.4 Tags & Notes
**Value**: Add context beyond categories (e.g., "reimbursable", "trip:chicago")  
**Scope**: Tags array + notes field per transaction  
**Chunks**:
1. [ ] Add `tags` (array) and `notes` (text) columns
2. [ ] Bot: "spent 50 groceries #reimbursable"
3. [ ] Search by tag
4. [ ] Bulk tag operations
5. [ ] Tag autocomplete

**Dependencies**: None  
**Breaking changes**: None

---

## Phase 2: Intelligence Layer
*Goal: Automate the tedious, surface the important*

### 2.1 Smart Review Queue
**Value**: Daily "needs attention" list instead of reviewing everything  
**Scope**: Flag transactions that need human review  
**Chunks**:
1. [ ] Flag: uncategorized transactions
2. [ ] Flag: new merchants (first time seen)
3. [ ] Flag: unusual amounts (2σ+ from merchant average)
4. [ ] `/review` command in bot (shows queue, swipe to approve)
5. [ ] Web inbox view
6. [ ] "Approve all" for trusted merchants

**Dependencies**: 1.2, 1.3  
**Breaking changes**: None

---

### 2.2 Transfer Detection
**Value**: Don't count credit card payments as "spending"  
**Scope**: Identify internal transfers, exclude from spending totals  
**Chunks**:
1. [ ] Detect matching debits/credits (same amount, close dates)
2. [ ] `is_transfer` flag
3. [ ] Exclude transfers from category spending reports
4. [ ] Manual "mark as transfer" option
5. [ ] Reimbursement tracking (expense → income match)

**Dependencies**: None  
**Breaking changes**: None (flag is additive)

---

### 2.3 Anomaly Detection
**Value**: "Heads up: unusual $500 charge at a merchant you've never used"  
**Scope**: Real-time alerts for suspicious activity  
**Chunks**:
1. [ ] Large transaction alerts (configurable threshold)
2. [ ] New merchant alerts
3. [ ] Duplicate charge detection (same amount, same day)
4. [ ] Missing expected recurring (paycheck didn't arrive)
5. [ ] Telegram notification on anomaly

**Dependencies**: 1.1 (for recurring), 1.2 (for merchant matching)  
**Breaking changes**: None

---

### 2.4 Split Transactions
**Value**: $150 at Target → $100 groceries + $50 household  
**Scope**: Allow one transaction to have multiple category allocations  
**Chunks**:
1. [ ] `transaction_splits` table (parent_id, category, amount)
2. [ ] Bot: "split 150 target: 100 groceries, 50 household"
3. [ ] Reports sum splits correctly
4. [ ] Web UI for splitting
5. [ ] Split templates for common merchants

**Dependencies**: None  
**Breaking changes**: None (new table, original transaction intact)

---

## Phase 3: Cashflow & Forecasting
*Goal: See the future, not just the past*

### 3.1 Cashflow Forecast
**Value**: "You'll hit $0 on Feb 19 unless..."  
**Scope**: Project balance based on recurring + scheduled  
**Chunks**:
1. [ ] Calculate recurring income/expense totals
2. [ ] Project 30/60/90 day balance curve
3. [ ] `/forecast` command
4. [ ] Visual chart in web UI
5. [ ] Warning when projected to go negative

**Dependencies**: 1.1 (recurring detection)  
**Breaking changes**: None

---

### 3.2 Bill Calendar
**Value**: See all bills on a calendar, track paid/unpaid  
**Scope**: Due dates + payment status for recurring bills  
**Chunks**:
1. [ ] `bills` table (merchant, amount, due_day, autopay flag)
2. [ ] Auto-populate from detected recurring
3. [ ] Mark as paid when matching transaction arrives
4. [ ] `/bills` command
5. [ ] Calendar view in web UI
6. [ ] Reminder notifications (3 days before due)

**Dependencies**: 1.1  
**Breaking changes**: None

---

### 3.3 Scheduled Transactions
**Value**: Plan future expenses (rent due, paycheck coming)  
**Scope**: Transactions with future dates, included in forecast  
**Chunks**:
1. [ ] Allow transactions with future `date`
2. [ ] Show as "pending" in UI
3. [ ] Auto-convert to actual when date arrives
4. [ ] Bot: "schedule 1500 rent on the 1st"
5. [ ] Recurring schedule creation

**Dependencies**: 3.1  
**Breaking changes**: None

---

## Phase 4: Budgeting
*Goal: Intentional spending, not just tracking*

### 4.1 Monthly Budgets (Envelope Style)
**Value**: "Groceries: $400/month, $127 remaining"  
**Scope**: Per-category monthly limits  
**Chunks**:
1. [ ] `budgets` table (category, amount, period)
2. [ ] Calculate spent vs budget
3. [ ] `/budget` command shows all categories
4. [ ] Progress bars in web UI
5. [ ] Alert when 80% / 100% reached
6. [ ] Rollover option (carry unused to next month)

**Dependencies**: 1.3 (needs good categorization)  
**Breaking changes**: None

---

### 4.2 Goal-Based Savings (Sinking Funds)
**Value**: "Car repair fund: $1,200 / $2,000 target"  
**Scope**: Track progress toward specific savings goals  
**Chunks**:
1. [ ] `goals` table (name, target_amount, deadline, current)
2. [ ] Allocate transactions to goals
3. [ ] Monthly contribution suggestions
4. [ ] Progress visualization
5. [ ] "Goal reached" celebration 🎉

**Dependencies**: None  
**Breaking changes**: None

---

### 4.3 Budget vs Actual Reports
**Value**: "Why was I over budget? Here's what happened"  
**Scope**: Explainable budget analysis  
**Chunks**:
1. [ ] Monthly summary with variance
2. [ ] Top merchants driving overspend
3. [ ] Comparison to previous month/year
4. [ ] AI-generated explanation ("Groceries up 23% due to holiday shopping")

**Dependencies**: 4.1, Phase 5 (AI)  
**Breaking changes**: None

---

## Phase 5: AI Assistant Layer
*Goal: Grounded, traceable insights—never hallucinated*

### 5.1 Natural Language Queries
**Value**: "How much did I spend on food last month?"  
**Scope**: Question → SQL → answer with citations  
**Chunks**:
1. [ ] Query parser (NL → structured query)
2. [ ] Safe SQL generation (read-only, parameterized)
3. [ ] Response with transaction citations
4. [ ] Bot integration: just ask questions naturally
5. [ ] "Show me the transactions" drill-down

**Dependencies**: All of Phase 1-2 (better data = better answers)  
**Breaking changes**: None

---

### 5.2 Auto-Insights
**Value**: "Your subscriptions increased $47 this month"  
**Scope**: Proactive observations pushed to user  
**Chunks**:
1. [ ] Weekly insight generation job
2. [ ] Spending trend changes
3. [ ] New recurring detected
4. [ ] Category drift warnings
5. [ ] Telegram digest with insights

**Dependencies**: 1.1, 2.3  
**Breaking changes**: None

---

### 5.3 Budget Coaching
**Value**: "If you cut streaming by $30, you could fund your car repair goal 2 months sooner"  
**Scope**: Actionable suggestions based on goals + spending  
**Chunks**:
1. [ ] Analyze discretionary vs essential
2. [ ] Identify "cuttable" expenses
3. [ ] Calculate goal impact
4. [ ] Present tradeoffs
5. [ ] Track if user acts on suggestion

**Dependencies**: 4.1, 4.2, 5.1  
**Breaking changes**: None

---

## Phase 6: Multi-Account & Aggregation
*Goal: See the full picture across all accounts*

### 6.1 Multiple Accounts
**Value**: Track checking, savings, credit cards separately  
**Scope**: Account entity with balances  
**Chunks**:
1. [ ] `accounts` table (name, type, institution, balance)
2. [ ] Transactions link to account
3. [ ] Per-account balance view
4. [ ] Net worth = sum(assets) - sum(liabilities)
5. [ ] Account icons/colors

**Dependencies**: None (but significant schema addition)  
**Breaking changes**: ⚠️ Needs migration for existing transactions

---

### 6.2 Manual Account Entry
**Value**: Track home value, car loan, cash on hand  
**Scope**: Accounts without transaction feeds  
**Chunks**:
1. [ ] Manual balance updates
2. [ ] Balance history tracking
3. [ ] Include in net worth
4. [ ] Reminder to update periodically

**Dependencies**: 6.1  
**Breaking changes**: None

---

### 6.3 Institution Sync (Plaid/MX)
**Value**: Automatic transaction import from banks  
**Scope**: Connect to aggregator API  
**Chunks**:
1. [ ] Plaid Link integration
2. [ ] Store connection credentials securely
3. [ ] Sync job (daily)
4. [ ] Sync status dashboard
5. [ ] Error handling + retry
6. [ ] De-duplication with manual entries

**Dependencies**: 6.1  
**Breaking changes**: None (but significant infrastructure)

---

## Phase 7: Household & Sharing
*Goal: Family finances, together*

### 7.1 Multi-User Households
**Value**: Jolene + Chris see shared finances  
**Scope**: Shared access with permissions  
**Chunks**:
1. [ ] `households` table, user membership
2. [ ] Shared vs personal transactions
3. [ ] Permission levels (view / edit / admin)
4. [ ] Invite flow
5. [ ] Activity log per user

**Dependencies**: 6.1  
**Breaking changes**: None

---

### 7.2 Reimbursements & Splits
**Value**: "Chris owes Jolene $47 for groceries"  
**Scope**: Track who paid, who owes  
**Chunks**:
1. [ ] "Paid by" field on transactions
2. [ ] Split calculator
3. [ ] Running balance between members
4. [ ] Settlement tracking
5. [ ] Venmo/PayPal integration (optional)

**Dependencies**: 7.1  
**Breaking changes**: None

---

## Phase 8: Advanced Features
*Goal: Power-user capabilities*

### 8.1 Import/Export
- CSV import with column mapping
- OFX/QFX import
- Full data export (JSON/CSV)
- Migration tools

### 8.2 Attachments & Receipts
- Photo upload per transaction
- PDF storage
- OCR → auto-match to transaction

### 8.3 API & Webhooks
- REST API for automation
- Webhooks on transaction events
- n8n integration recipes

### 8.4 Debt Payoff Planner
- Avalanche vs snowball comparison
- Interest saved projections
- Payment schedule

### 8.5 Tax Prep Helpers
- Deductible category flagging
- Annual summary by tax category
- 1099 interest tracking

---

## Security & Trust (Always)
*These are non-negotiable and built into every phase*

- [ ] Encryption at rest (PostgreSQL)
- [ ] HTTPS only (Caddy handles this ✅)
- [ ] JWT with expiration
- [ ] Rate limiting on API
- [ ] Audit log for sensitive changes
- [ ] AI never invents data—must cite transactions
- [ ] Data export on demand
- [ ] Account deletion capability

---

## Recommended Implementation Order

```
Phase 1.1: Recurring Detection     ← START HERE
Phase 1.2: Merchant Normalization
Phase 1.3: Auto-Categorization Rules
Phase 1.4: Tags & Notes
Phase 2.1: Smart Review Queue
Phase 3.1: Cashflow Forecast
Phase 4.1: Monthly Budgets
Phase 5.1: Natural Language Queries
Phase 6.1: Multiple Accounts
```

---

## First Feature: Recurring Detection

**Why this first?**
1. ✅ Immediate value—see your subscriptions today
2. ✅ Zero schema changes required (analysis only)
3. ✅ Foundation for forecasting (Phase 3)
4. ✅ Works with existing transaction data
5. ✅ Non-breaking—purely additive
6. ✅ Jolene can use it right away via bot

**Implementation Plan** → See `RECURRING-DETECTION.md`

---

*Last updated: 2026-02-10*
