# Feature: Recurring Detection

> **Status**: 🟡 Ready to implement  
> **Priority**: Phase 1.1 (First feature)  
> **Breaking changes**: None

---

## Overview

Automatically detect recurring transactions (subscriptions, bills, income) from transaction history. No manual setup required—just analyze what's already there.

---

## User Value

| User Story | Benefit |
|------------|---------|
| "Show me my subscriptions" | See all recurring charges in one place |
| "What bills do I have?" | Know what's coming before it hits |
| "How much do I spend on subscriptions?" | Total monthly recurring spend |
| "Did my paycheck arrive?" | Track expected income |

---

## Technical Approach

### Detection Algorithm

```
For each merchant:
  1. Group transactions by normalized merchant name
  2. If count >= 3 transactions:
     - Calculate intervals between transactions
     - Check if intervals are consistent (±3 days tolerance)
     - Identify pattern: weekly / biweekly / monthly / quarterly / annual
  3. If pattern detected:
     - Calculate average amount
     - Predict next occurrence
     - Flag as recurring
```

### Pattern Matching

| Pattern | Interval | Tolerance |
|---------|----------|-----------|
| Weekly | 7 days | ±2 days |
| Biweekly | 14 days | ±2 days |
| Monthly | 28-31 days | ±3 days |
| Quarterly | 89-92 days | ±5 days |
| Annual | 360-370 days | ±7 days |

### Amount Variance

- Fixed: same amount every time (Netflix $15.99)
- Variable: similar but not identical (Electric bill $80-120)
- Threshold: ±20% from average = still "same" recurring

---

## Implementation Chunks

### Chunk 1: Core Detection Logic (Backend)
**Estimate**: 2-3 hours

```javascript
// New file: backend/services/recurring.js

async function detectRecurring(userId) {
  // 1. Get all transactions grouped by merchant
  // 2. For each merchant with 3+ transactions:
  //    - Sort by date
  //    - Calculate intervals
  //    - Check for pattern
  // 3. Return array of detected recurring items
}

async function getRecurringSummary(userId) {
  // Returns: { 
  //   subscriptions: [...],
  //   bills: [...],
  //   income: [...],
  //   totalMonthly: 123.45
  // }
}
```

**Files to create**:
- `backend/services/recurring.js`

**Files to modify**:
- `backend/server.js` (add routes)

---

### Chunk 2: API Endpoints
**Estimate**: 1 hour

```
GET /api/recurring
  → List all detected recurring transactions
  → Response: { recurring: [...], summary: {...} }

GET /api/recurring/:id
  → Details for one recurring item
  → Response: { merchant, amount, frequency, nextDate, history: [...] }

POST /api/recurring/:id/dismiss
  → Mark as "not recurring" (user override)

POST /api/recurring/:id/confirm
  → Confirm as recurring (boosts confidence)
```

---

### Chunk 3: Bot Command
**Estimate**: 1-2 hours

```
/subscriptions or /subs
  → "📊 Your Recurring Charges:
     
     Monthly ($147.94):
     • Netflix - $15.99
     • Spotify - $10.99
     • Car Insurance - $120.96
     
     Expected Income ($4,200/mo):
     • Paycheck - $2,100 (biweekly)
     
     💡 Next bill: Netflix on Feb 15"
```

**Files to modify**:
- `integrations/bot.js` or `bot-enhanced.js`

---

### Chunk 4: Transaction Flag
**Estimate**: 1 hour

Add soft flag to transactions (no schema change needed—computed on read):

```javascript
// When fetching transactions, add:
transaction.is_recurring = recurringMerchants.includes(transaction.merchant);
transaction.recurring_info = { frequency: 'monthly', next_date: '2026-03-01' };
```

Or, add optional column (non-breaking):
```sql
ALTER TABLE transactions ADD COLUMN recurring_id UUID REFERENCES recurring(id);
```

---

### Chunk 5: Web UI Component
**Estimate**: 2-3 hours

- New "Subscriptions" tab/section
- List view with merchant, amount, frequency
- Monthly total at top
- "Next 7 days" upcoming bills
- Click to see transaction history

---

### Chunk 6: Predictions & Alerts
**Estimate**: 2 hours

- Calculate next expected date for each recurring
- "Missing recurring" detection (paycheck didn't arrive)
- Telegram alert: "⚠️ Expected paycheck didn't arrive today"

---

## Data Model (Optional Enhancement)

If we want to persist recurring items (not just compute on-the-fly):

```sql
CREATE TABLE recurring (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  merchant VARCHAR(255),
  merchant_normalized VARCHAR(255),
  category_id UUID REFERENCES categories(id),
  amount_avg DECIMAL(10,2),
  amount_min DECIMAL(10,2),
  amount_max DECIMAL(10,2),
  frequency VARCHAR(20), -- weekly, biweekly, monthly, quarterly, annual
  interval_days INTEGER,
  last_date DATE,
  next_expected DATE,
  is_income BOOLEAN DEFAULT false,
  is_confirmed BOOLEAN DEFAULT false, -- user confirmed
  is_dismissed BOOLEAN DEFAULT false, -- user said "not recurring"
  confidence DECIMAL(3,2), -- 0.00 to 1.00
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_recurring_user ON recurring(user_id);
CREATE INDEX idx_recurring_next ON recurring(next_expected);
```

**Note**: This table is optional for v1. We can start with computed-only approach.

---

## Testing Scenarios

| Scenario | Expected Result |
|----------|-----------------|
| Netflix $15.99 monthly for 6 months | ✅ Detected as monthly, $15.99 |
| Electric bill $80-$120 monthly | ✅ Detected as monthly, variable amount |
| Paycheck $2,100 biweekly | ✅ Detected as biweekly income |
| Amazon orders (random) | ❌ Not detected (irregular) |
| One-time $500 purchase | ❌ Not detected (only 1 transaction) |
| Gym membership, cancelled 3 months ago | ✅ Detected but flagged as "possibly ended" |

---

## Success Metrics

- [ ] Detects 90%+ of actual subscriptions
- [ ] False positive rate < 10%
- [ ] Response time < 500ms for /api/recurring
- [ ] Jolene says "that's right!" when she sees her subscriptions

---

## Rollout Plan

1. **Day 1**: Implement core detection + API
2. **Day 2**: Add bot command, test with Jolene's data
3. **Day 3**: Web UI component
4. **Day 4**: Alerts for missing recurring
5. **Day 5**: Polish based on feedback

---

## Dependencies

- None! Works with existing transaction data.

## Risks

| Risk | Mitigation |
|------|------------|
| Not enough transaction history | Require 3+ occurrences, lower confidence for new patterns |
| Merchant name variations | Implement basic normalization first (Phase 1.2) |
| Variable amounts confuse detection | Allow ±20% variance, flag as "variable" |

---

## Open Questions

1. Should we persist recurring items in DB or compute on-the-fly?
   - **Recommendation**: Start computed, add persistence if performance needs it

2. How to handle cancelled subscriptions?
   - **Recommendation**: Flag as "possibly ended" if no transaction in 2x expected interval

3. Include in balance calculations?
   - **Recommendation**: Yes, for forecasting (Phase 3.1)

---

*Ready to build? Let's go! 🐾*
