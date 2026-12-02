# High-Level Design — British Auction RFQ

## 1. Overview

BidForge is a simplified RFQ (Request for Quotation) platform that runs **British auctions**. Suppliers submit open, price-based quotes while a buyer-defined clock controls when bidding ends. Late bidding activity can extend the close time, but a **forced close time** is an absolute hard stop.

The system is a small full-stack application:

| Layer | Technology | Purpose |
| --- | --- | --- |
| UI | React 18 + Vite + TypeScript | Auction list, auction detail, RFQ creation, live bidding |
| API | Node.js + Express + TypeScript | REST endpoints, validation, error handling |
| Domain | `AuctionService` + pure rules engine | Bid ranking, trigger evaluation, extension and close logic |
| Persistence | SQLite (better-sqlite3, WAL) | RFQs, suppliers, bids, immutable auction activity log |
| Runtime job | In-process scheduler (1 s) | Opens scheduled auctions, closes expired auctions, writes audit events |

The repository is a monorepo with two npm workspaces: `server/` and `client/`.

---

## 2. Goals and non-goals

### Goals

1. Create RFQs with a configurable British-auction ruleset.
2. Accept supplier bids with charge breakdown, transit time and quote validity.
3. Rank suppliers by their best total price (L1, L2, L3, …).
4. Extend the bid close time automatically when qualifying activity happens inside the trigger window.
5. Never allow bidding or an extension past the forced close time.
6. Expose the live state: current L1, current close time, forced close, status, bids and extension reasons.
7. Provide a complete audit trail of bids and extensions.

### Non-goals (assignment scope)

- Authentication / multi-tenancy / role-based access.
- Payments, contract award workflow, notifications, document attachments.
- Multi-region deployment or horizontal scaling (see [§10](#10-production-hardening) for how this would evolve).

---

## 3. Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser"]
        UI["React SPA<br/>Auction list · Detail · Create"]
    end

    subgraph Node["Node.js single process"]
        API["Express REST API<br/>/api/rfqs · /api/suppliers"]
        SVC["AuctionService<br/>transactions · DTO mapping · events"]
        ENG["Auction Rules Engine<br/>(pure functions)<br/>ranking · trigger evaluation · cap"]
        SCH["Scheduler<br/>every 1 second"]
        STATIC["Static file server<br/>client/dist"]
    end

    DB[("SQLite (WAL)<br/>rfqs · bids · suppliers · auction_events")]

    UI -->|"fetch JSON, poll every 2.5–3 s"| API
    UI -.->|"production build"| STATIC
    API --> SVC
    SVC --> ENG
    SCH -->|"refreshExpiredAuctions()"| SVC
    SVC --> DB
    STATIC -.->|"index.html + assets"| UI
```

### Component responsibilities

| Component | Responsibility |
| --- | --- |
| `client/src/pages/AuctionList.tsx` | Board of all British auctions, status filters, search, live countdown, polling |
| `client/src/pages/AuctionDetail.tsx` | Ranking, all bids, configuration, activity log, live countdown, bid submission |
| `client/src/pages/CreateRfq.tsx` | RFQ form with X/Y configuration, trigger toggles, schedule validation and preview |
| `client/src/components/BidForm.tsx` | Supplier selection/creation, charge breakdown, quote validity, submit flow |
| `server/src/routes/api.ts` | HTTP parsing, zod validation, status codes |
| `server/src/auction/service.ts` | Transactional bid application, ranking queries, extension events, lifecycle sweep |
| `server/src/auction/engine.ts` | Pure ranking and extension rules; fully unit tested |
| `server/src/db.ts` / `schema.ts` | SQLite connection, pragmas, schema creation |
| `server/src/index.ts` | Express setup, static client hosting, scheduler, graceful shutdown |
| `server/src/seed.ts` | Relative-time demo data (active, scheduled, closed, force-closed, extended) |

---

## 4. Data model

Full DDL and column notes: [`SCHEMA.md`](./SCHEMA.md).

```mermaid
erDiagram
    suppliers ||--o{ bids : submits
    rfqs ||--o{ bids : receives
    rfqs ||--o{ auction_events : logs

    suppliers {
        TEXT id PK
        TEXT name UK
        TEXT email
        TEXT created_at
    }

    rfqs {
        TEXT id PK
        TEXT ref_no UK
        TEXT name
        TEXT auction_type
        TEXT currency
        TEXT bid_start_at
        TEXT bid_close_at
        TEXT forced_close_at
        TEXT pickup_date
        INTEGER trigger_window_minutes
        INTEGER extension_minutes
        INTEGER trigger_on_bid
        INTEGER trigger_on_any_rank_change
        INTEGER trigger_on_l1_change
        TEXT status
        TEXT created_at
    }

    bids {
        TEXT id PK
        TEXT rfq_id FK
        TEXT supplier_id FK
        REAL freight_charges
        REAL origin_charges
        REAL destination_charges
        REAL total_amount
        INTEGER transit_days
        TEXT validity_date
        TEXT notes
        TEXT created_at
    }

    auction_events {
        TEXT id PK
        TEXT rfq_id FK
        TEXT type
        TEXT message
        TEXT metadata
        TEXT created_at
    }
```

All timestamps are stored as **UTC ISO-8601 strings** (`2026-06-01T12:00:00.000Z`). Lexicographic ordering is therefore chronological, and all comparisons are unambiguous across time zones.

The API returns camelCase DTOs; the database uses snake_case.

---

## 5. Core workflows

### 5.1 Create RFQ

```mermaid
sequenceDiagram
    actor Buyer
    participant UI as React
    participant API as Express
    participant SVC as AuctionService
    participant DB as SQLite

    Buyer->>UI: Fill RFQ, schedule, X/Y, triggers
    UI->>UI: Validate start < close < forced
    UI->>API: POST /api/rfqs
    API->>API: Zod validation (dates, ranges, triggers)
    API->>SVC: createRfq(input)
    SVC->>SVC: close > now, forced > close, start < close
    SVC->>DB: INSERT rfqs (status ACTIVE or SCHEDULED)
    SVC->>DB: INSERT auction_events (RFQ_CREATED)
    SVC-->>API: RFQ detail
    API-->>UI: 201 Created
    UI->>UI: Navigate to /rfqs/:id
```

- If `bid_start_at <= now < bid_close_at`, the auction starts as `ACTIVE`; otherwise it is `SCHEDULED`.
- A close time in the past is rejected.
- The reference number is generated as `RFQ-<year>-<sequence>`.

### 5.2 Bid submission and extension

```mermaid
sequenceDiagram
    actor Supplier
    participant UI as React
    participant API as Express
    participant SVC as AuctionService
    participant ENG as Rules Engine
    participant DB as SQLite
    participant SCH as Scheduler

    Supplier->>UI: Submit bid (charges, transit, validity)
    UI->>API: POST /api/rfqs/:id/bids
    API->>SVC: placeBid(rfqId, input)
    SVC->>SVC: refreshExpiredAuctions(now)
    SVC->>DB: BEGIN; read RFQ (status, close, forced, triggers)
    alt not active or now >= close
        SVC-->>API: 409 AUCTION_CLOSED / AUCTION_NOT_STARTED
    else active
        SVC->>DB: Read ranking BEFORE (best bid per supplier)
        SVC->>DB: INSERT bid
        SVC->>DB: Read ranking AFTER
        SVC->>ENG: evaluateExtension(now, closeAt, forcedCloseAt, X, Y, triggers, before, after)
        alt qualifying activity in window
            ENG-->>SVC: reasons + newCloseAt = min(close + Y, forced)
            SVC->>DB: UPDATE bid_close_at
            SVC->>DB: INSERT AUCTION_EXTENDED event (+ reasons)
        end
        SVC->>DB: INSERT BID_SUBMITTED event
        SVC->>DB: COMMIT
        SVC-->>API: bid + updated RFQ + ranking + extension result
    end
    API-->>UI: 201 Created
    UI->>UI: Toast: extension amount, reasons, new close

    loop every 1 second
        SCH->>SVC: refreshExpiredAuctions()
        SVC->>DB: close/force-close expired auctions + log
    end
```

### 5.3 Auction lifecycle sweep

`refreshExpiredAuctions()` runs both on a 1-second interval and at the start of every read/write request, so the API is consistent even after a restart or if timers were paused.

```text
SCHEDULED + bid_start_at <= now        -> ACTIVE     (AUCTION_STARTED event)
ACTIVE    + bid_close_at  <= now:
    if bid_close_at == forced_close_at  -> FORCE_CLOSED (AUCTION_FORCE_CLOSED)
    else                                -> CLOSED       (AUCTION_CLOSED)
```

The status reflects **where the close time landed**, not when the sweep happened. If a normal auction (close earlier than forced) is swept late after downtime, it is still `CLOSED`; only a close time that reached the forced close is `FORCE_CLOSED`. Closure events are timestamped with the effective close time, while `metadata.detectedAt` records when the sweep observed it.

---

## 6. British auction rules

### 6.1 Configuration

| Parameter | Meaning | Validation |
| --- | --- | --- |
| Trigger window `X` | Monitor activity in the final X minutes before close | integer, 1–1440 |
| Extension `Y` | Extra minutes added once when a triggering bid arrives | integer, 1–240 |
| Trigger: bid received | Extend when any bid arrives in the window | boolean |
| Trigger: any rank change | Extend when any supplier's leaderboard position changes | boolean |
| Trigger: L1 change | Extend only when the lowest-priced supplier changes | boolean |

### 6.2 Ranking

- Only each supplier's **best (lowest) bid** is used for ranking.
- Rank order: total amount ascending, then earlier submission, then bid id (deterministic tie-break).
- Positions are strict: exactly one L1, one L2, one L3, and so on.
- Every bid row is still retained and displayed, even if a better bid from the same supplier exists.

### 6.3 Extension decision (pure function)

```ts
if (now < closeAt - X * 60_000 || now >= closeAt) return null; // outside window
reasons = []
if (triggers.bidReceived)                   reasons.push("BID_RECEIVED")
if (triggers.anyRankChange && rankChanged)  reasons.push("RANK_CHANGE")
if (triggers.l1Change && l1Changed)         reasons.push("L1_CHANGE")
if (reasons.empty) return null;

newCloseAt = min(closeAt + Y * 60_000, forcedCloseAt)
if (newCloseAt <= closeAt) return null;     // already at forced close
return { reasons, newCloseAt, addedMinutes, cappedByForcedClose };
```

A bid can extend the auction **at most once**, no matter how many trigger conditions matched.

### 6.4 Hard invariants

1. `bidStart < bidClose <= forcedClose` for every stored RFQ.
2. A bid is accepted only while `status = ACTIVE` and `now < bid_close_at`.
3. The close time is updated only to `min(close + Y, forcedClose)`.
4. Once `bid_close_at = forced_close_at`, further bids cannot extend the close.
5. At/after the forced close, the auction becomes `FORCE_CLOSED` and bids are rejected.
6. Extensions are recorded as append-only `AUCTION_EXTENDED` events with reasons.

These are enforced at three levels: service validation, pure engine, and database `CHECK` constraints.

### 6.5 Example

| Event | Time (local) | Close before | Result |
| --- | --- | --- | --- |
| Configured | — | 6:00 PM | X = 10, Y = 5, forced = 6:20 PM |
| Bid received | 5:55 PM | 6:00 PM | Inside 5:50–6:00 → close 6:05 PM |
| L1 change | 6:01 PM | 6:05 PM | Inside 5:55–6:05 → close 6:10 PM |
| Bid received | 6:08 PM | 6:10 PM | Inside 6:00–6:10 → close 6:15 PM |
| Bid received | 6:12 PM | 6:15 PM | Proposed 6:20 PM = forced close → close 6:20 PM (capped) |
| Bid received | 6:19 PM | 6:20 PM | Accepted, but cannot extend: close already at forced close |
| Sweep | 6:20 PM | 6:20 PM | `FORCE_CLOSED`; bidding stops |

---

## 7. API design

Base URL: `/api`

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Liveness probe |
| `GET` | `/suppliers` | List suppliers |
| `POST` | `/suppliers` | Create a supplier (`name`, optional `email`) |
| `GET` | `/rfqs?status=ACTIVE` | List British auctions; status filter optional |
| `POST` | `/rfqs` | Create an RFQ with British-auction config |
| `GET` | `/rfqs/:id` | RFQ, ranking, all bids, activity log |
| `POST` | `/rfqs/:id/bids` | Submit a bid; returns extension decision |

Errors use:

```json
{
  "error": {
    "message": "Forced close time must be after bid close time",
    "code": "VALIDATION_ERROR",
    "details": {}
  }
}
```

Key status codes: `400` validation, `404` not found, `409` auction closed / supplier exists, `500` unexpected.

---

## 8. Concurrency and consistency

- **Single writer.** Node's event loop plus better-sqlite3's synchronous API means bid application is serialized. A bid + ranking snapshot + extension update + events are wrapped in one SQLite transaction, so no partial state is visible.
- **Double close check.** The bid handler refreshes expiry, then re-checks status and close time inside the transaction. A bid that arrives exactly as the auction expires is rejected.
- **Idempotent sweep.** Status updates use `WHERE status = 'ACTIVE'` / `'SCHEDULED'` guards, so overlapping sweeps cannot double-log a closure.
- **Clock injection.** `AuctionService` accepts a clock function, enabling deterministic tests and relative-time demo seeding.
- **Restart safety.** Because every request sweeps first, closing and starting do not depend on the timer surviving a restart.

---

## 9. Testing

- `server/tests/engine.test.ts` — ranking, tie-breaks, window boundaries, trigger flags, cap at forced close.
- `server/tests/service.test.ts` — end-to-end service tests with in-memory SQLite and a controllable clock: creation validation, ranking, extension triggers, sliding windows, forced-close cap, closed/force-closed rejection, bid validation.

Run with `npm test`. Current suite: **28 tests**.

---

## 10. Production hardening

The assignment scope is deliberately small, but a production version would add:

- **PostgreSQL** with row-level locking / `SELECT ... FOR UPDATE` for multi-instance writes.
- **Distributed scheduler** (e.g. a job queue with a lease) so one node runs lifecycle sweeps.
- **WebSockets/SSE** instead of polling for live auction updates.
- **Authentication and roles** (buyer, supplier, admin) with per-tenant isolation and supplier identity verification.
- **Immutable audit storage** / event sourcing for the activity log.
- **Observability**: structured logs, metrics for bids/extensions/rejections, alerting on forced-close events.
- **Rate limiting, idempotency keys** on bid submission, and anti-sniping protections beyond the trigger window.
- **Timezone-aware UI** with buyer/supplier local time display (already supported via ISO storage and browser formatting).
