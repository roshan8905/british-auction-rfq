# Schema Design — British Auction RFQ

The application uses **SQLite** (via `better-sqlite3`) with WAL journaling. The canonical schema lives in [`../server/src/schema.ts`](../server/src/schema.ts). This document explains the model and reproduces the DDL.

## 1. Entity-relationship diagram

```mermaid
erDiagram
    suppliers ||--o{ bids : "submits"
    rfqs ||--o{ bids : "receives"
    rfqs ||--o{ auction_events : "audits"

    suppliers {
        TEXT id PK
        TEXT name "UNIQUE, case-insensitive"
        TEXT email "nullable"
        TEXT created_at
    }

    rfqs {
        TEXT id PK
        TEXT ref_no "UNIQUE"
        TEXT name
        TEXT description "nullable"
        TEXT auction_type "BRITISH"
        TEXT currency "USD/EUR/INR/..."
        TEXT bid_start_at "UTC ISO-8601"
        TEXT bid_close_at "UTC ISO-8601, mutable"
        TEXT forced_close_at "UTC ISO-8601, immutable"
        TEXT pickup_date "nullable"
        INTEGER trigger_window_minutes "X"
        INTEGER extension_minutes "Y"
        INTEGER trigger_on_bid "0/1"
        INTEGER trigger_on_any_rank_change "0/1"
        INTEGER trigger_on_l1_change "0/1"
        TEXT status "SCHEDULED|ACTIVE|CLOSED|FORCE_CLOSED"
        TEXT created_at
    }

    bids {
        TEXT id PK
        TEXT rfq_id FK
        TEXT supplier_id FK
        REAL freight_charges
        REAL origin_charges
        REAL destination_charges
        REAL total_amount "stored computed total"
        INTEGER transit_days
        TEXT validity_date
        TEXT notes "nullable"
        TEXT created_at
    }

    auction_events {
        TEXT id PK
        TEXT rfq_id FK
        TEXT type "event enum"
        TEXT message "human-readable"
        TEXT metadata "JSON"
        TEXT created_at
    }
```

## 2. DDL

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS suppliers (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email       TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rfqs (
  id                          TEXT PRIMARY KEY,
  ref_no                      TEXT NOT NULL UNIQUE,
  name                        TEXT NOT NULL,
  description                 TEXT,
  auction_type                TEXT NOT NULL DEFAULT 'BRITISH'
                                CHECK (auction_type IN ('BRITISH')),
  currency                    TEXT NOT NULL DEFAULT 'USD',
  bid_start_at                TEXT NOT NULL,
  bid_close_at                TEXT NOT NULL,
  forced_close_at             TEXT NOT NULL,
  pickup_date                 TEXT,
  trigger_window_minutes      INTEGER NOT NULL CHECK (trigger_window_minutes > 0),
  extension_minutes           INTEGER NOT NULL CHECK (extension_minutes > 0),
  trigger_on_bid              INTEGER NOT NULL DEFAULT 1 CHECK (trigger_on_bid IN (0, 1)),
  trigger_on_any_rank_change  INTEGER NOT NULL DEFAULT 1 CHECK (trigger_on_any_rank_change IN (0, 1)),
  trigger_on_l1_change        INTEGER NOT NULL DEFAULT 1 CHECK (trigger_on_l1_change IN (0, 1)),
  status                      TEXT NOT NULL DEFAULT 'SCHEDULED'
                                CHECK (status IN ('SCHEDULED', 'ACTIVE', 'CLOSED', 'FORCE_CLOSED')),
  created_at                  TEXT NOT NULL,
  CHECK (bid_start_at < bid_close_at),
  -- Equality is allowed because a capped extension may land exactly on the
  -- forced close time. Creation validation still requires close < forced.
  CHECK (bid_close_at <= forced_close_at)
);

CREATE INDEX IF NOT EXISTS idx_rfqs_status ON rfqs (status);
CREATE INDEX IF NOT EXISTS idx_rfqs_close ON rfqs (bid_close_at);

CREATE TABLE IF NOT EXISTS bids (
  id                    TEXT PRIMARY KEY,
  rfq_id                TEXT NOT NULL REFERENCES rfqs (id) ON DELETE CASCADE,
  supplier_id           TEXT NOT NULL REFERENCES suppliers (id),
  freight_charges       REAL NOT NULL CHECK (freight_charges >= 0),
  origin_charges        REAL NOT NULL CHECK (origin_charges >= 0),
  destination_charges   REAL NOT NULL CHECK (destination_charges >= 0),
  total_amount          REAL NOT NULL CHECK (total_amount > 0),
  transit_days          INTEGER NOT NULL CHECK (transit_days > 0),
  validity_date         TEXT NOT NULL,
  notes                 TEXT,
  created_at            TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bids_rfq ON bids (rfq_id);
CREATE INDEX IF NOT EXISTS idx_bids_rfq_price ON bids (rfq_id, total_amount);
CREATE INDEX IF NOT EXISTS idx_bids_supplier ON bids (supplier_id);

CREATE TABLE IF NOT EXISTS auction_events (
  id          TEXT PRIMARY KEY,
  rfq_id      TEXT NOT NULL REFERENCES rfqs (id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN (
                'RFQ_CREATED',
                'AUCTION_STARTED',
                'BID_SUBMITTED',
                'AUCTION_EXTENDED',
                'AUCTION_CLOSED',
                'AUCTION_FORCE_CLOSED'
              )),
  message     TEXT NOT NULL,
  metadata    TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_rfq ON auction_events (rfq_id, created_at);
```

## 3. Table notes

### `suppliers`

- Suppliers are global (no tenant column) for this simplified assignment.
- `name` is case-insensitively unique so the same carrier is not accidentally duplicated.
- In a full product, supplier identity would be an authenticated organisation with contact and compliance data.

### `rfqs`

- `auction_type` is constrained to `BRITISH`; the column makes future auction types additive.
- `ref_no` is the human-readable ID: `RFQ-<year>-<4-digit sequence>`.
- `bid_close_at` is **mutable** — the only field extensions change.
- `forced_close_at` is set at creation and never modified.
- `trigger_window_minutes` (X) and `extension_minutes` (Y) are positive integers. API validation additionally bounds X to 1440 and Y to 240.
- Trigger flags are stored as `0/1` integers, mapped to booleans by the service.
- `status` drives the UI badge and bid acceptance. It transitions only via `AuctionService.refreshExpiredAuctions()`.
- `CHECK (bid_close_at <= forced_close_at)` allows the capped-extension case where equality is reached. Creation-time validation and the engine still guarantee `close < forced` initially and `close ≤ forced` forever.

### `bids`

- Every submitted quote is retained — a supplier may bid multiple times.
- `total_amount` is computed and stored for efficient ranking and listing (`freight + origin + destination`, rounded to 2 decimals). Storing it also makes the bid an immutable snapshot even if fee logic changes later.
- `validity_date` is the supplier's quote validity (`YYYY-MM-DD` or full date-time); the service rejects dates in the past.
- `notes` holds optional terms/assumptions.
- Indexes support per-RFQ ranking (`rfq_id, total_amount`) and per-supplier best-bid lookups.

### `auction_events`

- Append-only audit trail. The API never updates or deletes events.
- `type` is the event taxonomy:
  - `RFQ_CREATED` — configuration snapshot
  - `AUCTION_STARTED` — scheduled → active
  - `BID_SUBMITTED` — supplier, charge breakdown, total, transit, validity
  - `AUCTION_EXTENDED` — reasons, previous/new close, added minutes, cap flag, ranking before/after
  - `AUCTION_CLOSED` — normal close with L1 summary
  - `AUCTION_FORCE_CLOSED` — forced close with L1 summary
- `metadata` is JSON for structured data used by the detail page (e.g. extension reason chips).
- `message` is a pre-rendered human-readable string, so the log is useful even without the UI.

## 4. Ranking query semantics

Ranking is computed from each supplier's lowest bid. This is the effective logic:

```sql
WITH best AS (
  SELECT b.*,
         ROW_NUMBER() OVER (
           PARTITION BY b.supplier_id
           ORDER BY b.total_amount ASC, b.created_at ASC, b.id ASC
         ) AS rn
  FROM bids b
  WHERE b.rfq_id = ?
)
SELECT s.name, best.total_amount, best.created_at
FROM best
JOIN suppliers s ON s.id = best.supplier_id
WHERE best.rn = 1
ORDER BY best.total_amount ASC, best.created_at ASC, best.id ASC;
```

The implementation performs the same logic in TypeScript (`rankSuppliers` in `server/src/auction/engine.ts`) so it can be shared with the pure trigger-evaluation tests. Positions are strict (`L1`, `L2`, …), with ties broken by the earlier submission, then by bid id.

## 5. Why timestamps are TEXT

SQLite has no native timestamp type. ISO-8601 UTC strings:

- sort correctly with plain `<=` / `ORDER BY` (all values come from `Date.toISOString()`, fixed width);
- survive JSON round-trips without timezone ambiguity;
- are human-readable in the database;
- let the UI convert to the viewer's local zone with `Intl.DateTimeFormat`.

## 6. Transaction boundaries

`placeBid` runs as one SQLite transaction:

1. read RFQ state,
2. validate status / close time / supplier / validity,
3. read ranking before,
4. insert bid,
5. read ranking after,
6. evaluate extension,
7. optionally update `bid_close_at`,
8. insert `BID_SUBMITTED` and `AUCTION_EXTENDED` events.

Either the complete bid + extension + audit trail commits, or nothing does. The lifecycle sweep uses guarded updates (`WHERE status = 'ACTIVE'`) so a repeated sweep cannot close or log twice.
