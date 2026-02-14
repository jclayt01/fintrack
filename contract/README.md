# Transaction Normalized Contract

This contract defines the standard payload for ingesting transactions into FinTrack. It ensures idempotency and consistency across different data sources (bank CSV, n8n workflows, manual entry).

## Schema

See `transaction-normalized.json` for the JSON Schema.

## Key Fields

- **external_id**: Deterministic hash used for deduplication. Format suggestion: `source|account|date|amount|merchant|hash`. Example: `chase|card|2026-02-01|42.17|sq_taco_place|a1b2c3`.
- **posted_at**: ISO 8601 timestamp (UTC) when the transaction posted.
- **amount**: Negative for expenses, positive for income.
- **account_key**: Maps to the `accounts` table via a `key` column (to be added). Currently, you can map to account `name` or add a `key` column.
- **description_raw**: Original bank description.
- **category_hint**: Suggestion only; final category is determined by rules or human review.
- **needs_review**: If true, transaction enters the `needs_review` queue.

## Usage

### n8n Workflow

1. Parse source file (CSV, OFX, QFX) into normalized objects.
2. Compute `external_id` using deterministic hashing.
3. POST to `https://<your-domain>/api/import/transactions` with JSON array of normalized transactions.
4. Handle response: imported, duplicate, error.

### OpenClaw Agent

- Query `needs_review` table for pending items.
- Suggest categories via AI suggestions (store in `ai_suggestions` table).
- Trigger n8n webhooks for batch processing.

## Migration Notes

- The current `transactions` table stores a denormalized `amount`. The `entries` table stores split legs.
- The normalized payload will be transformed into a balanced transaction with two entries (or more for splits).
- `account_key` should map to an existing account. If missing, default to `Uncategorized` expense account.

## Pinning

This contract is version‑controlled. Any changes must be backward compatible or accompanied by a migration plan.