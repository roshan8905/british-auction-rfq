/**
 * Database schema for the British Auction RFQ system.
 * SQLite is used for a zero-config, single-file database.
 */
export const SCHEMA_SQL = `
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
`;
