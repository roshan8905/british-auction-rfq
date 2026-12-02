import { randomUUID } from "node:crypto";
import type { DB } from "../db.js";
import { HttpError } from "../errors.js";
import type {
  AuctionEventDto,
  BidDto,
  BidSubmissionDto,
  RankedSupplierDto,
  RfqDetailDto,
  RfqDto,
  RfqStatus,
  SupplierDto
} from "../types.js";
import type { CreateRfqInput, PlaceBidInput } from "../validation.js";
import {
  evaluateExtension,
  rankSuppliers,
  roundMoney,
  snapshotRanking,
  type ExtensionReason,
  type RankedSupplier
} from "./engine.js";

const MINUTE = 60_000;

interface RfqRow {
  id: string;
  ref_no: string;
  name: string;
  description: string | null;
  auction_type: "BRITISH";
  currency: string;
  bid_start_at: string;
  bid_close_at: string;
  forced_close_at: string;
  pickup_date: string | null;
  trigger_window_minutes: number;
  extension_minutes: number;
  trigger_on_bid: number;
  trigger_on_any_rank_change: number;
  trigger_on_l1_change: number;
  status: RfqStatus;
  created_at: string;
  lowest_bid: number | null;
  lowest_bidder: string | null;
  bid_count: number;
  supplier_count: number;
  extension_count: number;
}

interface BidRow {
  id: string;
  rfq_id: string;
  supplier_id: string;
  supplier_name: string;
  freight_charges: number;
  origin_charges: number;
  destination_charges: number;
  total_amount: number;
  transit_days: number;
  validity_date: string;
  notes: string | null;
  created_at: string;
}

interface EventRow {
  id: string;
  type: string;
  message: string;
  metadata: string;
  created_at: string;
}

interface SupplierRow {
  id: string;
  name: string;
  email: string | null;
  created_at: string;
}

const RFQ_SELECT = `
  SELECT
    r.*,
    (SELECT MIN(b.total_amount) FROM bids b WHERE b.rfq_id = r.id) AS lowest_bid,
    (SELECT s.name
       FROM bids b JOIN suppliers s ON s.id = b.supplier_id
      WHERE b.rfq_id = r.id
      ORDER BY b.total_amount ASC, b.created_at ASC, b.id ASC
      LIMIT 1) AS lowest_bidder,
    (SELECT COUNT(*) FROM bids b WHERE b.rfq_id = r.id) AS bid_count,
    (SELECT COUNT(DISTINCT b.supplier_id) FROM bids b WHERE b.rfq_id = r.id) AS supplier_count,
    (SELECT COUNT(*) FROM auction_events e WHERE e.rfq_id = r.id AND e.type = 'AUCTION_EXTENDED') AS extension_count
  FROM rfqs r
`;

/**
 * Domain service for RFQs and British-auction bidding.
 *
 * The clock is injectable so the auction can be tested (and demo data seeded)
 * deterministically without waiting for real time to pass.
 */
export class AuctionService {
  constructor(
    private readonly db: DB,
    private readonly clock: () => number = () => Date.now()
  ) {}

  // ---------------------------------------------------------------- suppliers

  listSuppliers(): SupplierDto[] {
    const rows = this.db
      .prepare("SELECT * FROM suppliers ORDER BY name COLLATE NOCASE ASC")
      .all() as SupplierRow[];
    return rows.map(toSupplierDto);
  }

  createSupplier(input: { name: string; email?: string | null }): SupplierDto {
    const id = randomUUID();
    const now = new Date(this.clock()).toISOString();
    try {
      this.db
        .prepare("INSERT INTO suppliers (id, name, email, created_at) VALUES (?, ?, ?, ?)")
        .run(id, input.name.trim(), input.email?.trim() || null, now);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new HttpError(409, "A supplier with that name already exists", "SUPPLIER_EXISTS");
      }
      throw error;
    }
    const row = this.db.prepare("SELECT * FROM suppliers WHERE id = ?").get(id) as SupplierRow;
    return toSupplierDto(row);
  }

  // --------------------------------------------------------------------- RFQs

  createRfq(input: CreateRfqInput): RfqDetailDto {
    const now = this.clock();
    const startAt = Date.parse(input.bidStartAt);
    const closeAt = Date.parse(input.bidCloseAt);
    const forcedCloseAt = Date.parse(input.forcedCloseAt);

    if (closeAt <= now) {
      throw new HttpError(400, "Bid close time must be in the future", "VALIDATION_ERROR");
    }
    if (!(startAt < closeAt)) {
      throw new HttpError(400, "Bid close time must be after bid start time", "VALIDATION_ERROR");
    }
    if (forcedCloseAt <= closeAt) {
      throw new HttpError(400, "Forced close time must be after bid close time", "VALIDATION_ERROR");
    }

    const id = randomUUID();
    const status: RfqStatus = startAt <= now ? "ACTIVE" : "SCHEDULED";
    const createdAt = new Date(now).toISOString();
    const currency = input.currency.toUpperCase();
    const triggers = {
      bidReceived: input.triggers?.bidReceived ?? true,
      anyRankChange: input.triggers?.anyRankChange ?? true,
      l1Change: input.triggers?.l1Change ?? true
    };

    const refNo = this.nextRefNo(now);

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO rfqs (
             id, ref_no, name, description, auction_type, currency,
             bid_start_at, bid_close_at, forced_close_at, pickup_date,
             trigger_window_minutes, extension_minutes,
             trigger_on_bid, trigger_on_any_rank_change, trigger_on_l1_change,
             status, created_at
           ) VALUES (?, ?, ?, ?, 'BRITISH', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          refNo,
          input.name.trim(),
          input.description?.trim() || null,
          currency,
          new Date(startAt).toISOString(),
          new Date(closeAt).toISOString(),
          new Date(forcedCloseAt).toISOString(),
          input.pickupDate?.trim() || null,
          input.triggerWindowMinutes,
          input.extensionMinutes,
          triggers.bidReceived ? 1 : 0,
          triggers.anyRankChange ? 1 : 0,
          triggers.l1Change ? 1 : 0,
          status,
          createdAt
        );

      const triggerLabels = describeTriggerFlags(triggers);
      this.addEvent(
        id,
        "RFQ_CREATED",
        `British auction created. Bid close ${formatUtc(closeAt)}, forced close ${formatUtc(forcedCloseAt)}. ` +
          `Trigger window ${input.triggerWindowMinutes} min, extension ${input.extensionMinutes} min. ` +
          `Triggers: ${triggerLabels}.`,
        {
          triggerWindowMinutes: input.triggerWindowMinutes,
          extensionMinutes: input.extensionMinutes,
          triggers,
          bidCloseAt: new Date(closeAt).toISOString(),
          forcedCloseAt: new Date(forcedCloseAt).toISOString()
        },
        now
      );
    })();

    return this.getRfqDetail(id);
  }

  listRfqs(status?: RfqStatus): RfqDto[] {
    this.refreshExpiredAuctions();
    const rows = this.db
      .prepare(
        `${RFQ_SELECT}
         WHERE (? IS NULL OR r.status = ?)
         ORDER BY
           CASE r.status
             WHEN 'ACTIVE' THEN 0
             WHEN 'SCHEDULED' THEN 1
             WHEN 'FORCE_CLOSED' THEN 2
             ELSE 3
           END,
           CASE WHEN r.status IN ('ACTIVE', 'SCHEDULED') THEN r.bid_close_at END ASC,
           r.forced_close_at DESC`
      )
      .all(status ?? null, status ?? null) as RfqRow[];
    return rows.map(toRfqDto);
  }

  getRfqDetail(id: string): RfqDetailDto {
    this.refreshExpiredAuctions();
    const row = this.fetchRfqRow(id);
    if (!row) throw new HttpError(404, "RFQ not found", "NOT_FOUND");

    const ranking = this.getRanking(id);
    const rankBySupplier = new Map(ranking.map((entry) => [entry.supplierId, entry]));
    const bids = this.getBidRows(id).map((bid) => {
      const best = rankBySupplier.get(bid.supplier_id);
      const isBest = best?.bestBidId === bid.id;
      return toBidDto(bid, isBest ? best!.rankLabel : null);
    });

    const events = this.db
      .prepare("SELECT * FROM auction_events WHERE rfq_id = ? ORDER BY created_at ASC, rowid ASC")
      .all(id) as EventRow[];

    return {
      rfq: toRfqDto(row),
      ranking: ranking.map(toRankedSupplierDto),
      bids,
      events: events.map(toEventDto)
    };
  }

  // --------------------------------------------------------------------- bids

  placeBid(rfqId: string, input: PlaceBidInput): BidSubmissionDto {
    this.refreshExpiredAuctions();
    const now = this.clock();
    const nowIso = new Date(now).toISOString();

    const result = this.db.transaction((): BidSubmissionDto => {
      const rfq = this.fetchRfqRow(rfqId);
      if (!rfq) throw new HttpError(404, "RFQ not found", "NOT_FOUND");

      if (rfq.status === "SCHEDULED") {
        throw new HttpError(409, "Bidding has not started yet", "AUCTION_NOT_STARTED");
      }
      if (rfq.status !== "ACTIVE") {
        throw new HttpError(
          409,
          rfq.status === "FORCE_CLOSED"
            ? "Auction is force closed. Bidding is no longer accepted."
            : "Auction is closed. Bidding is no longer accepted.",
          "AUCTION_CLOSED"
        );
      }

      const closeAt = Date.parse(rfq.bid_close_at);
      const forcedCloseAt = Date.parse(rfq.forced_close_at);
      if (now >= closeAt) {
        throw new HttpError(409, "Bid close time has passed. Bidding is closed.", "AUCTION_CLOSED");
      }

      const supplier = this.db
        .prepare("SELECT * FROM suppliers WHERE id = ?")
        .get(input.supplierId) as SupplierRow | undefined;
      if (!supplier) throw new HttpError(404, "Supplier not found", "NOT_FOUND");

      assertValidityDate(input.validityDate, now);

      const freight = roundMoney(input.freightCharges);
      const origin = roundMoney(input.originCharges);
      const destination = roundMoney(input.destinationCharges);
      const total = roundMoney(freight + origin + destination);
      if (total <= 0) {
        throw new HttpError(400, "Total bid amount must be greater than zero", "VALIDATION_ERROR");
      }

      const beforeRanked = this.getRanking(rfqId);
      const before = snapshotRanking(beforeRanked);

      const bidId = randomUUID();
      this.db
        .prepare(
          `INSERT INTO bids (
             id, rfq_id, supplier_id, freight_charges, origin_charges,
             destination_charges, total_amount, transit_days, validity_date, notes, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          bidId,
          rfqId,
          supplier.id,
          freight,
          origin,
          destination,
          total,
          input.transitDays,
          input.validityDate.trim(),
          input.notes?.trim() || null,
          nowIso
        );

      this.addEvent(
        rfqId,
        "BID_SUBMITTED",
        `${supplier.name} submitted a bid of ${moneyLabel(rfq.currency, total)} ` +
          `(freight ${moneyLabel(rfq.currency, freight)}, origin ${moneyLabel(rfq.currency, origin)}, ` +
          `destination ${moneyLabel(rfq.currency, destination)}; transit ${input.transitDays} day(s)).`,
        {
          bidId,
          supplierId: supplier.id,
          supplierName: supplier.name,
          total,
          freightCharges: freight,
          originCharges: origin,
          destinationCharges: destination,
          transitDays: input.transitDays,
          validityDate: input.validityDate
        },
        now
      );

      const afterRanked = this.getRanking(rfqId);
      const after = snapshotRanking(afterRanked);

      const triggers = {
        bidReceived: rfq.trigger_on_bid === 1,
        anyRankChange: rfq.trigger_on_any_rank_change === 1,
        l1Change: rfq.trigger_on_l1_change === 1
      };

      const decision = evaluateExtension({
        now,
        closeAt,
        forcedCloseAt,
        triggerWindowMinutes: rfq.trigger_window_minutes,
        extensionMinutes: rfq.extension_minutes,
        triggers,
        before,
        after
      });

      let extension: BidSubmissionDto["extension"] = {
        extended: false,
        reasons: [],
        previousCloseAt: null,
        newCloseAt: null,
        addedMinutes: 0,
        cappedByForcedClose: false
      };

      if (decision) {
        this.db
          .prepare("UPDATE rfqs SET bid_close_at = ? WHERE id = ?")
          .run(new Date(decision.newCloseAt).toISOString(), rfqId);

        const reasonText = describeExtensionReasons({
          reasons: decision.reasons,
          triggerWindowMinutes: rfq.trigger_window_minutes,
          beforeRanked,
          afterRanked
        });

        const cappedText = decision.cappedByForcedClose
          ? " Extension was capped at the forced close time."
          : "";

        this.addEvent(
          rfqId,
          "AUCTION_EXTENDED",
          `Auction extended by ${formatMinutes(decision.addedMinutes)} → closes ${formatUtc(decision.newCloseAt)}. ` +
            `${reasonText}.${cappedText}`,
          {
            reasons: decision.reasons,
            previousCloseAt: new Date(decision.previousCloseAt).toISOString(),
            newCloseAt: new Date(decision.newCloseAt).toISOString(),
            addedMinutes: decision.addedMinutes,
            cappedByForcedClose: decision.cappedByForcedClose,
            triggerWindowMinutes: rfq.trigger_window_minutes,
            extensionMinutes: rfq.extension_minutes,
            bidId,
            triggerSupplier: supplier.name,
            rankingBefore: before.order,
            rankingAfter: after.order
          },
          now
        );

        extension = {
          extended: true,
          reasons: decision.reasons,
          previousCloseAt: new Date(decision.previousCloseAt).toISOString(),
          newCloseAt: new Date(decision.newCloseAt).toISOString(),
          addedMinutes: decision.addedMinutes,
          cappedByForcedClose: decision.cappedByForcedClose
        };
      }

      const updatedRow = this.fetchRfqRow(rfqId)!;
      const bidRow: BidRow = {
        id: bidId,
        rfq_id: rfqId,
        supplier_id: supplier.id,
        supplier_name: supplier.name,
        freight_charges: freight,
        origin_charges: origin,
        destination_charges: destination,
        total_amount: total,
        transit_days: input.transitDays,
        validity_date: input.validityDate.trim(),
        notes: input.notes?.trim() || null,
        created_at: nowIso
      };
      const position = afterRanked.find((entry) => entry.supplierId === supplier.id);

      return {
        bid: toBidDto(bidRow, position?.rankLabel ?? null),
        rfq: toRfqDto(updatedRow),
        ranking: afterRanked.map(toRankedSupplierDto),
        extension
      };
    })();

    return result;
  }

  // ---------------------------------------------------------------- lifecycle

  /**
   * Moves scheduled auctions to active and closes auctions whose close time
   * has passed. Called by the scheduler and before every read/write so the
   * API is always consistent, even after a server restart.
   */
  refreshExpiredAuctions(now: number = this.clock()): { started: number; closed: number } {
    const nowIso = new Date(now).toISOString();
    let started = 0;
    let closed = 0;

    const scheduled = this.db
      .prepare("SELECT * FROM rfqs WHERE status = 'SCHEDULED' AND bid_start_at <= ?")
      .all(nowIso) as RfqRow[];

    for (const rfq of scheduled) {
      const changes = this.db
        .prepare("UPDATE rfqs SET status = 'ACTIVE' WHERE id = ? AND status = 'SCHEDULED'")
        .run(rfq.id);
      if (changes.changes > 0) {
        started += 1;
        this.addEvent(
          rfq.id,
          "AUCTION_STARTED",
          `Bidding opened for ${rfq.ref_no}.`,
          { bidStartAt: rfq.bid_start_at },
          now
        );
      }
    }

    const active = this.db
      .prepare("SELECT * FROM rfqs WHERE status = 'ACTIVE' AND bid_close_at <= ?")
      .all(nowIso) as RfqRow[];

    for (const rfq of active) {
      const closeAt = Date.parse(rfq.bid_close_at);
      const forcedCloseAt = Date.parse(rfq.forced_close_at);
      // The close time can only reach the forced close via a capped extension.
      // If a sweep runs late, a normal close must still be reported as CLOSED.
      const isForceClose = closeAt >= forcedCloseAt;
      const status: RfqStatus = isForceClose ? "FORCE_CLOSED" : "CLOSED";

      const changes = this.db
        .prepare("UPDATE rfqs SET status = ? WHERE id = ? AND status = 'ACTIVE'")
        .run(status, rfq.id);
      if (changes.changes === 0) continue;
      closed += 1;

      const ranking = this.getRanking(rfq.id);
      const best = ranking[0];
      const stats = this.db
        .prepare(
          `SELECT COUNT(*) AS bids, COUNT(DISTINCT supplier_id) AS suppliers
           FROM bids WHERE rfq_id = ?`
        )
        .get(rfq.id) as { bids: number; suppliers: number };

      const summary = best
        ? `L1: ${best.supplierName} at ${moneyLabel(rfq.currency, best.total)} after ` +
          `${stats.bids} bid(s) from ${stats.suppliers} supplier(s).`
        : "No bids were received.";
      const label = isForceClose ? "force closed" : "closed";

      this.addEvent(
        rfq.id,
        isForceClose ? "AUCTION_FORCE_CLOSED" : "AUCTION_CLOSED",
        `Auction ${label} at ${formatUtc(closeAt)}. Bidding is no longer accepted. ${summary}`,
        {
          status,
          closedAt: new Date(closeAt).toISOString(),
          detectedAt: nowIso,
          forcedCloseAt: rfq.forced_close_at,
          lowestBid: best?.total ?? null,
          lowestBidder: best?.supplierName ?? null,
          bidCount: stats.bids,
          supplierCount: stats.suppliers,
          cappedByForcedClose: isForceClose
        },
        closeAt
      );
    }

    return { started, closed };
  }

  // ----------------------------------------------------------------- helpers

  private fetchRfqRow(id: string): RfqRow | undefined {
    return this.db.prepare(`${RFQ_SELECT} WHERE r.id = ?`).get(id) as RfqRow | undefined;
  }

  private getBidRows(rfqId: string): BidRow[] {
    return this.db
      .prepare(
        `SELECT b.*, s.name AS supplier_name
         FROM bids b
         JOIN suppliers s ON s.id = b.supplier_id
         WHERE b.rfq_id = ?
         ORDER BY b.total_amount ASC, b.created_at ASC, b.id ASC`
      )
      .all(rfqId) as BidRow[];
  }

  private getRanking(rfqId: string): RankedSupplier[] {
    const rows = this.getBidRows(rfqId);
    return rankSuppliers(
      rows.map((row) => ({
        bidId: row.id,
        supplierId: row.supplier_id,
        supplierName: row.supplier_name,
        total: row.total_amount,
        submittedAt: Date.parse(row.created_at)
      }))
    );
  }

  private addEvent(
    rfqId: string,
    type: string,
    message: string,
    metadata: Record<string, unknown> = {},
    at: number = this.clock()
  ): void {
    this.db
      .prepare(
        "INSERT INTO auction_events (id, rfq_id, type, message, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .run(randomUUID(), rfqId, type, message, JSON.stringify(metadata), new Date(at).toISOString());
  }

  private nextRefNo(now: number): string {
    const year = new Date(now).getUTCFullYear();
    const prefix = `RFQ-${year}-`;
    const row = this.db
      .prepare("SELECT COALESCE(MAX(CAST(substr(ref_no, 10) AS INTEGER)), 0) AS seq FROM rfqs WHERE ref_no LIKE ?")
      .get(`${prefix}%`) as { seq: number };
    return `${prefix}${String(row.seq + 1).padStart(4, "0")}`;
  }
}

// -------------------------------------------------------------------- mapping

function toRfqDto(row: RfqRow): RfqDto {
  return {
    id: row.id,
    refNo: row.ref_no,
    name: row.name,
    description: row.description,
    auctionType: "BRITISH",
    currency: row.currency,
    bidStartAt: row.bid_start_at,
    bidCloseAt: row.bid_close_at,
    forcedCloseAt: row.forced_close_at,
    pickupDate: row.pickup_date,
    status: row.status,
    createdAt: row.created_at,
    triggerWindowMinutes: row.trigger_window_minutes,
    extensionMinutes: row.extension_minutes,
    triggers: {
      bidReceived: row.trigger_on_bid === 1,
      anyRankChange: row.trigger_on_any_rank_change === 1,
      l1Change: row.trigger_on_l1_change === 1
    },
    lowestBid: row.lowest_bid,
    lowestBidder: row.lowest_bidder,
    bidCount: row.bid_count,
    supplierCount: row.supplier_count,
    extensionCount: row.extension_count
  };
}

function toRankedSupplierDto(entry: RankedSupplier): RankedSupplierDto {
  return {
    supplierId: entry.supplierId,
    supplierName: entry.supplierName,
    bestBidId: entry.bestBidId,
    total: entry.total,
    submittedAt: new Date(entry.submittedAt).toISOString(),
    position: entry.position,
    rankLabel: entry.rankLabel
  };
}

function toBidDto(row: BidRow, rankLabel: string | null): BidDto {
  return {
    id: row.id,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    freightCharges: row.freight_charges,
    originCharges: row.origin_charges,
    destinationCharges: row.destination_charges,
    totalAmount: row.total_amount,
    transitDays: row.transit_days,
    validityDate: row.validity_date,
    notes: row.notes,
    createdAt: row.created_at,
    isBestOfSupplier: rankLabel !== null,
    rankLabel
  };
}

function toEventDto(row: EventRow): AuctionEventDto {
  let metadata: Record<string, unknown> = {};
  try {
    metadata = JSON.parse(row.metadata) as Record<string, unknown>;
  } catch {
    metadata = {};
  }
  return {
    id: row.id,
    type: row.type,
    message: row.message,
    metadata,
    createdAt: row.created_at
  };
}

function toSupplierDto(row: SupplierRow): SupplierDto {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    createdAt: row.created_at
  };
}

// -------------------------------------------------------------------- helpers

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string" &&
    (error as { code: string }).code.startsWith("SQLITE_CONSTRAINT")
  );
}

function assertValidityDate(value: string, now: number): void {
  const raw = value.trim();
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  const parsed = Date.parse(isDateOnly ? `${raw}T00:00:00.000Z` : raw);
  if (Number.isNaN(parsed)) {
    throw new HttpError(400, "Quote validity must be a valid date", "VALIDATION_ERROR");
  }
  const todayUtc = Date.parse(new Date(now).toISOString().slice(0, 10) + "T00:00:00.000Z");
  if (parsed < todayUtc) {
    throw new HttpError(400, "Quote validity cannot be in the past", "VALIDATION_ERROR");
  }
}

function moneyLabel(currency: string, amount: number): string {
  const formatted = (Math.round(amount * 100) / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return `${currency} ${formatted}`;
}

const dateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC"
});

function formatUtc(ms: number): string {
  return `${dateTimeFormatter.format(new Date(ms)).replace(",", "")} UTC`;
}

function formatMinutes(minutes: number): string {
  const rounded = Math.round(minutes * 100) / 100;
  return `${rounded} min`;
}

function describeTriggerFlags(triggers: { bidReceived: boolean; anyRankChange: boolean; l1Change: boolean }): string {
  const labels: string[] = [];
  if (triggers.bidReceived) labels.push("bid received");
  if (triggers.anyRankChange) labels.push("any rank change");
  if (triggers.l1Change) labels.push("L1 change");
  return labels.length > 0 ? labels.join(", ") : "none";
}

function describeExtensionReasons(args: {
  reasons: ExtensionReason[];
  triggerWindowMinutes: number;
  beforeRanked: RankedSupplier[];
  afterRanked: RankedSupplier[];
}): string {
  const { reasons, triggerWindowMinutes, beforeRanked, afterRanked } = args;
  const beforeName = (id: string | null) =>
    id ? beforeRanked.find((entry) => entry.supplierId === id)?.supplierName ?? id : null;
  const afterName = (id: string | null) =>
    id ? afterRanked.find((entry) => entry.supplierId === id)?.supplierName ?? id : null;

  const beforeSnapshot = snapshotRanking(beforeRanked);
  const afterSnapshot = snapshotRanking(afterRanked);
  const phrases: string[] = [];

  if (reasons.includes("BID_RECEIVED")) {
    phrases.push(`bid received inside the ${triggerWindowMinutes}-minute trigger window`);
  }

  if (reasons.includes("RANK_CHANGE")) {
    const changes: string[] = [];
    const suppliers = new Set([
      ...Object.keys(beforeSnapshot.positions),
      ...Object.keys(afterSnapshot.positions)
    ]);
    for (const supplierId of suppliers) {
      const before = beforeSnapshot.positions[supplierId];
      const after = afterSnapshot.positions[supplierId];
      if (before === after) continue;
      const name =
        afterName(supplierId) ?? beforeName(supplierId) ?? "Unknown supplier";
      if (!before) changes.push(`${name} entered at L${after}`);
      else if (!after) changes.push(`${name} left at L${before}`);
      else changes.push(`${name} L${before} → L${after}`);
    }
    phrases.push(
      changes.length > 0 ? `ranking changed (${changes.slice(0, 3).join(", ")})` : "supplier ranking changed"
    );
  }

  if (reasons.includes("L1_CHANGE")) {
    phrases.push(
      `L1 changed from ${beforeName(beforeSnapshot.l1) ?? "none"} to ${afterName(afterSnapshot.l1) ?? "none"}`
    );
  }

  const text = phrases.join("; ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
