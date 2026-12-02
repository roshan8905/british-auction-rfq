# BidForge — British Auction RFQ System

A full-stack RFQ platform for running **British auctions**: suppliers submit open, price-based quotes; late bidding can automatically extend the auction; and a **forced close time** guarantees bidding stops no matter what.

Built for the "British Auction in RFQ System" assignment.
<br/>
React + TypeScript · Express + TypeScript · SQLite · 28 automated tests

![Auction board](docs/screenshots/auction-list.png)

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Assignment coverage](#assignment-coverage)
- [Architecture](#architecture)
- [Quick start](#quick-start)
- [Demo data](#demo-data)
- [Testing a live extension](#testing-a-live-extension)
- [API](#api)
- [Project structure](#project-structure)
- [Design decisions](#design-decisions)
- [Documentation](#documentation)

## Features

- **RFQ creation** with name, auto reference ID, bid start/close, forced close, pickup/service date, currency and full British-auction configuration.
- **Open bidding** with a detailed quote: carrier/supplier, freight charges, origin charges, destination charges, transit time, quote validity and notes.
- **Live ranking** (L1, L2, L3, …) based on each supplier's best total bid, with strict, deterministic tie-breaks.
- **Three configurable extension triggers**
  - bid received inside the last X minutes,
  - any supplier rank change,
  - L1 (lowest bidder) change only.
- **Automatic extension** by Y minutes, once per triggering bid, inside the trigger window.
- **Forced close protection**: every extension is capped at the forced close time; bids at/after close are rejected; forced-close status is recorded.
- **Auction board** with current L1, current bid close, forced close, status, bid counts, extension counts and live countdowns.
- **Auction detail** with ranking, every bid sorted by price, charge breakdown, validity, configuration and a complete activity log including extension reasons.
- **Live updates** via 2.5–3 s polling and client-side countdown timers.
- **Audit trail** for RFQ creation, auction start, each bid, each extension (with reasons) and closure.
- **Sensible demo data** seeded on first run: active, scheduled, closed, force-closed and extended auctions.

## Screenshots

### Auction board

![Auction board](docs/screenshots/auction-list.png)

### Auction detail, live bidding and activity log

![Auction detail](docs/screenshots/auction-detail.png)

### Extension audit trail with reasons

![Extension audit trail](docs/screenshots/extensions-log.png)

### Create an RFQ with British auction rules

![Create RFQ](docs/screenshots/create-rfq.png)

## Assignment coverage

| Requirement | Where |
| --- | --- |
| Create RFQ with British auction option | `client/src/pages/CreateRfq.tsx`, `POST /api/rfqs` |
| RFQ name / reference ID | `rfqs.name`, generated `rfqs.ref_no` (`RFQ-YYYY-NNNN`) |
| Bid start / close / forced close | Schedule section + validations on client, zod and service |
| Pickup / service date | RFQ form and detail |
| Quote form: carrier, freight, origin, destination, transit, validity | `client/src/components/BidForm.tsx`, `POST /api/rfqs/:id/bids` |
| Trigger window X | Per-RFQ `trigger_window_minutes` |
| Extension duration Y | Per-RFQ `extension_minutes` |
| Trigger: bid received in last X minutes | `triggers.bidReceived` |
| Trigger: any rank change | `triggers.anyRankChange` |
| Trigger: L1 change | `triggers.l1Change` |
| Forced close must be later than close | Zod + service + DB constraints |
| Extensions never pass forced close | `min(close + Y, forcedClose)` in the pure engine, DB `CHECK` |
| Auction listing page | `client/src/pages/AuctionList.tsx` |
| Listing: L1, close, forced close, status | Auction cards |
| Details: all bids sorted by price | Bid book table |
| Details: supplier ranking L1, L2, L3 | Leaderboard table |
| Details: charges and quote validity | Bid book columns |
| Details: configuration X/Y | Auction rules card |
| Activity log: bids, extensions, reasons | Timeline card + `AUCTION_EXTENDED` events |
| HLD + architecture diagram | [`docs/HLD.md`](docs/HLD.md) |
| Schema design | [`docs/SCHEMA.md`](docs/SCHEMA.md) |

## Architecture

```mermaid
flowchart LR
    UI["React SPA<br/>Vite + TypeScript"] -->|"REST /api, polling"| API["Express API"]
    API --> SVC["AuctionService<br/>transactions"]
    SVC --> ENG["Auction rules engine<br/>ranking + triggers + cap"]
    SCH["1s scheduler"] --> SVC
    SVC --> DB[("SQLite WAL")]
    API -.->|"serves production build"| UI
```

A detailed architecture diagram, sequence diagrams, extension algorithm and non-functional notes are in **[docs/HLD.md](docs/HLD.md)**.

## Quick start

### Prerequisites

- Node.js **20 or newer** (Node 22 recommended)
- npm 10+

### Development

```bash
git clone https://github.com/roshan8905/british-auction-rfq.git
cd british-auction-rfq
npm install
npm run dev
```

- UI: <http://localhost:5173>
- API: <http://localhost:4000/api/health>

`npm run dev` starts the Express API and the Vite dev server in parallel. Vite proxies `/api` to port 4000.

### Production-style run

```bash
npm run build     # builds client and server
npm start         # Express serves the built SPA + API on :4000
```

Open <http://localhost:4000>.

### Tests

```bash
npm test
```

Covers ranking, tie-breaks, trigger-window boundaries, every trigger type, sliding trigger windows, forced-close capping, close/force-close transitions and bid validation (28 tests).

### Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `4000` | API / production web server port |
| `DATABASE_PATH` | `server/data/auction.db` | SQLite file; use `:memory:` for ephemeral runs |
| `SEED_DEMO` | `true` | Set to `false` to start with an empty database |
| `VITE_API_BASE` | `/api` | API base URL used by the built frontend |

## Demo data

The first run creates five auctions with times relative to server start:

| Auction | Status | Configuration | What it shows |
| --- | --- | --- | --- |
| Warehousing — Mumbai Hub | Force closed | X=10, Y=30 | Extension capped at forced close, then hard stop |
| Express Courier — Mumbai → Delhi | Closed | X=15, Y=10 | Two extensions recorded in the activity log |
| Ocean Freight — Shanghai → Rotterdam | **Active** | X=20, Y=3 | Trigger window already open; bid to see a live extension |
| Air Cargo — Delhi → Frankfurt | **Active** | X=10, Y=5, L1-only | Bid + L1 trigger configuration |
| Bulk Cargo — Chennai → Singapore | Scheduled | X=10, Y=5 | Auction opens shortly after seed |

The **Ocean Freight** auction is seeded to stay open for roughly 15 minutes and its trigger window is active immediately, so you can submit a bid and watch the close time move.

To reset the demo: stop the server, delete `server/data/auction.db`, and restart.

## Testing a live extension

1. Open the **Ocean Freight** auction from the board.
2. Pick a supplier (or add a new one) in **Place a bid**.
3. Enter charges, transit time and validity, then submit.
4. Because the trigger window is open, the auction extends by 3 minutes and a toast explains the reasons.
5. The leaderboard, close countdown and activity log update automatically.
6. Try a bid on **Warehousing — Mumbai Hub**; submitting is rejected because it is force closed.

You can also create a fresh auction with the close time set ~2 minutes in the future, X = 5, Y = 2 and all triggers enabled, then bid to reproduce the behavior from scratch.

## API

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Health check |
| `GET` | `/api/suppliers` | List suppliers |
| `POST` | `/api/suppliers` | `{ "name": "...", "email": "..." }` |
| `GET` | `/api/rfqs?status=ACTIVE` | List British auctions |
| `POST` | `/api/rfqs` | Create an RFQ |
| `GET` | `/api/rfqs/:id` | RFQ + ranking + bids + events |
| `POST` | `/api/rfqs/:id/bids` | Submit a bid |

### Create RFQ example

```bash
curl -X POST http://localhost:4000/api/rfqs \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Ocean Freight — Shanghai to Rotterdam",
    "description": "2 x 40ft FCL containers",
    "currency": "USD",
    "bidStartAt": "2026-12-02T10:00:00.000Z",
    "bidCloseAt": "2026-12-02T12:00:00.000Z",
    "forcedCloseAt": "2026-12-02T13:00:00.000Z",
    "pickupDate": "2026-12-15",
    "triggerWindowMinutes": 10,
    "extensionMinutes": 5,
    "triggers": {
      "bidReceived": true,
      "anyRankChange": true,
      "l1Change": true
    }
  }'
```

### Submit bid example

```bash
curl -X POST http://localhost:4000/api/rfqs/<RFQ_ID>/bids \
  -H "Content-Type: application/json" \
  -d '{
    "supplierId": "<SUPPLIER_ID>",
    "freightCharges": 1600,
    "originCharges": 330,
    "destinationCharges": 480,
    "transitDays": 24,
    "validityDate": "2027-01-15",
    "notes": "Rate includes BAF"
  }'
```

The bid response includes the updated RFQ, latest ranking and:

```json
{
  "extension": {
    "extended": true,
    "reasons": ["BID_RECEIVED", "L1_CHANGE"],
    "previousCloseAt": "2026-12-02T12:00:00.000Z",
    "newCloseAt": "2026-12-02T12:05:00.000Z",
    "addedMinutes": 5,
    "cappedByForcedClose": false
  }
}
```

## Project structure

```text
british-auction-rfq/
├── client/
│   ├── src/
│   │   ├── components/         # Layout, StatusBadge, Countdown, BidForm, EventTimeline
│   │   ├── lib/                # API client, formatting, shared types
│   │   ├── pages/              # AuctionList, AuctionDetail, CreateRfq
│   │   ├── App.tsx
│   │   ├── main.tsx
│   │   └── styles.css
│   ├── index.html
│   └── vite.config.ts
├── server/
│   ├── src/
│   │   ├── auction/
│   │   │   ├── engine.ts       # pure ranking + extension rules
│   │   │   └── service.ts      # transactions, lifecycle, DTOs, events
│   │   ├── routes/api.ts
│   │   ├── schema.ts           # SQLite DDL
│   │   ├── db.ts
│   │   ├── errors.ts
│   │   ├── seed.ts
│   │   ├── types.ts
│   │   ├── validation.ts       # zod schemas
│   │   └── index.ts
│   └── tests/
│       ├── engine.test.ts
│       └── service.test.ts
├── docs/
│   ├── HLD.md
│   ├── SCHEMA.md
│   └── screenshots/
├── .github/workflows/ci.yml
└── README.md
```

## Design decisions

- **Server clock is authoritative.** The browser only renders countdowns; every bid, trigger and close decision uses the server's clock.
- **Pure rules engine.** Ranking and extension logic are separate from HTTP and SQL, so they are deterministic and unit-testable. `AuctionService` accepts an injectable clock.
- **One extension per bid.** A bid that satisfies multiple triggers still adds Y only once; all matched reasons are recorded.
- **Strict ranking.** Each supplier's lowest bid counts. Ties go to the earlier submission, then bid id, giving unique L1/L2/L3 positions.
- **Atomic bidding.** Read ranking → insert bid → rank again → extend → log happen in a single SQLite transaction.
- **Three-layer forced-close guard.** Engine caps at forced close, service rejects late bids, and the database forbids `bid_close_at > forced_close_at`.
- **Append-only audit log.** Extension reasons, old/new close times, cap flags and ranking snapshots are persisted in `auction_events.metadata`.
- **Restart-safe lifecycle.** The scheduler sweeps every second, and every API request also sweeps expired auctions before reading or writing.

## Documentation

- **[High-Level Design](docs/HLD.md)** — architecture, component responsibilities, sequence diagrams, rules, consistency, production hardening.
- **[Schema Design](docs/SCHEMA.md)** — ER diagram, full DDL, table notes, ranking query, transaction boundaries.

## License

MIT
