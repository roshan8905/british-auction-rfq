import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuctionService } from "../src/auction/service.js";
import { createDatabase, type DB } from "../src/db.js";
import { HttpError } from "../src/errors.js";
import { createRfqSchema, type CreateRfqInput } from "../src/validation.js";

const BASE = Date.parse("2026-06-01T12:00:00.000Z");
const MINUTE = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

let now: number;
let db: DB;
let service: AuctionService;

beforeEach(() => {
  now = BASE;
  db = createDatabase(":memory:");
  service = new AuctionService(db, () => now);
});

afterEach(() => {
  db.close();
});

function suppliers() {
  return {
    a: service.createSupplier({ name: "Alpha Freight" }),
    b: service.createSupplier({ name: "Beta Logistics" }),
    c: service.createSupplier({ name: "Gamma Shipping" })
  };
}

function makeRfq(overrides: Partial<CreateRfqInput> = {}) {
  return service.createRfq({
    name: "Test Ocean Freight Auction",
    description: "Unit test auction",
    currency: "USD",
    bidStartAt: iso(BASE - 60 * MINUTE),
    bidCloseAt: iso(BASE + 10 * MINUTE),
    forcedCloseAt: iso(BASE + 60 * MINUTE),
    pickupDate: "2026-06-15",
    triggerWindowMinutes: 5,
    extensionMinutes: 5,
    triggers: { bidReceived: true, anyRankChange: true, l1Change: true },
    ...overrides
  });
}

function submitBid(rfqId: string, supplierId: string, total: number) {
  return service.placeBid(rfqId, {
    supplierId,
    freightCharges: total,
    originCharges: 0,
    destinationCharges: 0,
    transitDays: 5,
    validityDate: "2026-12-31",
    notes: null
  });
}

describe("RFQ creation", () => {
  it("creates an active British auction with its configuration", () => {
    const detail = makeRfq({ triggerWindowMinutes: 10, extensionMinutes: 7 });
    expect(detail.rfq.status).toBe("ACTIVE");
    expect(detail.rfq.refNo).toMatch(/^RFQ-\d{4}-0001$/);
    expect(detail.rfq.triggerWindowMinutes).toBe(10);
    expect(detail.rfq.extensionMinutes).toBe(7);
    expect(detail.rfq.triggers).toEqual({ bidReceived: true, anyRankChange: true, l1Change: true });
    expect(detail.events[0].type).toBe("RFQ_CREATED");
  });

  it("creates a scheduled auction when bidding starts later", () => {
    const detail = makeRfq({
      bidStartAt: iso(BASE + 30 * MINUTE),
      bidCloseAt: iso(BASE + 60 * MINUTE),
      forcedCloseAt: iso(BASE + 120 * MINUTE)
    });
    expect(detail.rfq.status).toBe("SCHEDULED");
  });

  it("rejects a forced close time that is not after the bid close time", () => {
    expect(() =>
      makeRfq({ forcedCloseAt: iso(BASE + 10 * MINUTE) })
    ).toThrowError(HttpError);

    const result = createRfqSchema.safeParse({
      name: "Invalid auction",
      currency: "USD",
      bidStartAt: iso(BASE - MINUTE),
      bidCloseAt: iso(BASE + 10 * MINUTE),
      forcedCloseAt: iso(BASE + 5 * MINUTE),
      triggerWindowMinutes: 5,
      extensionMinutes: 5
    });
    expect(result.success).toBe(false);
  });

  it("rejects a close time in the past", () => {
    expect(() =>
      makeRfq({
        bidStartAt: iso(BASE - 30 * MINUTE),
        bidCloseAt: iso(BASE - 10 * MINUTE),
        forcedCloseAt: iso(BASE + 10 * MINUTE)
      })
    ).toThrowError(/future/);
  });
});

describe("bidding and ranking", () => {
  it("ranks suppliers by best bid and keeps all bid rows", () => {
    const { a, b } = suppliers();
    const rfq = makeRfq();
    now = BASE + 1 * MINUTE;
    submitBid(rfq.rfq.id, a.id, 120);
    now = BASE + 2 * MINUTE;
    submitBid(rfq.rfq.id, b.id, 100);
    now = BASE + 3 * MINUTE;
    submitBid(rfq.rfq.id, a.id, 90);

    const detail = service.getRfqDetail(rfq.rfq.id);
    expect(detail.ranking.map((entry) => [entry.supplierName, entry.rankLabel, entry.total])).toEqual([
      ["Alpha Freight", "L1", 90],
      ["Beta Logistics", "L2", 100]
    ]);
    expect(detail.bids).toHaveLength(3);
    expect(detail.bids[0].totalAmount).toBe(90);
    expect(detail.bids[0].rankLabel).toBe("L1");
    expect(detail.bids.filter((bid) => bid.isBestOfSupplier)).toHaveLength(2);
    expect(detail.rfq.bidCloseAt).toBe(iso(BASE + 10 * MINUTE));
  });

  it("rejects bids after the close time and does not accept them", () => {
    const { a } = suppliers();
    const rfq = makeRfq();
    now = BASE + 11 * MINUTE;

    expect(() => submitBid(rfq.rfq.id, a.id, 100)).toThrowError(/closed/i);
    expect(service.getRfqDetail(rfq.rfq.id).rfq.status).toBe("CLOSED");
  });
});

describe("British auction extension triggers", () => {
  it("extends when a bid is received inside the trigger window", () => {
    const { a } = suppliers();
    const rfq = makeRfq(); // close +10, window 5, extension 5
    now = BASE + 6 * MINUTE;

    const result = submitBid(rfq.rfq.id, a.id, 100);
    expect(result.extension.extended).toBe(true);
    expect(result.extension.reasons).toContain("BID_RECEIVED");
    expect(result.extension.reasons).toContain("L1_CHANGE");
    expect(result.extension.addedMinutes).toBe(5);
    expect(result.rfq.bidCloseAt).toBe(iso(BASE + 15 * MINUTE));

    const detail = service.getRfqDetail(rfq.rfq.id);
    expect(detail.rfq.extensionCount).toBe(1);
    expect(detail.events.some((event) => event.type === "AUCTION_EXTENDED")).toBe(true);
    const extensionEvent = detail.events.find((event) => event.type === "AUCTION_EXTENDED")!;
    expect(extensionEvent.message).toMatch(/L1 changed from none to Alpha Freight/);
  });

  it("does not extend for a bid received before the trigger window", () => {
    const { a } = suppliers();
    const rfq = makeRfq();
    now = BASE + 4 * MINUTE;

    const result = submitBid(rfq.rfq.id, a.id, 100);
    expect(result.extension.extended).toBe(false);
    expect(result.rfq.bidCloseAt).toBe(iso(BASE + 10 * MINUTE));
  });

  it("supports an L1-change-only trigger and ignores a lower-rank change", () => {
    const { a, b, c } = suppliers();
    const rfq = makeRfq({
      triggers: { bidReceived: false, anyRankChange: false, l1Change: true }
    });

    now = BASE + 1 * MINUTE;
    submitBid(rfq.rfq.id, a.id, 100);
    now = BASE + 2 * MINUTE;
    submitBid(rfq.rfq.id, b.id, 110);

    // C becomes L2 without touching L1 — no extension.
    now = BASE + 6 * MINUTE;
    const middleMove = submitBid(rfq.rfq.id, c.id, 105);
    expect(middleMove.extension.extended).toBe(false);

    // C becomes L1 — extension.
    now = BASE + 7 * MINUTE;
    const l1Move = submitBid(rfq.rfq.id, c.id, 90);
    expect(l1Move.extension.extended).toBe(true);
    expect(l1Move.extension.reasons).toEqual(["L1_CHANGE"]);
    expect(l1Move.rfq.bidCloseAt).toBe(iso(BASE + 15 * MINUTE));
  });

  it("supports any-rank-change without an L1 move", () => {
    const { a, b, c } = suppliers();
    const rfq = makeRfq({
      triggers: { bidReceived: false, anyRankChange: true, l1Change: false }
    });

    now = BASE + 1 * MINUTE;
    submitBid(rfq.rfq.id, a.id, 100);
    now = BASE + 2 * MINUTE;
    submitBid(rfq.rfq.id, b.id, 110);

    now = BASE + 6 * MINUTE;
    const result = submitBid(rfq.rfq.id, c.id, 105);
    expect(result.extension.extended).toBe(true);
    expect(result.extension.reasons).toEqual(["RANK_CHANGE"]);
  });

  it("does not extend when every trigger is disabled", () => {
    const { a } = suppliers();
    const rfq = makeRfq({
      triggers: { bidReceived: false, anyRankChange: false, l1Change: false }
    });
    now = BASE + 6 * MINUTE;
    expect(submitBid(rfq.rfq.id, a.id, 100).extension.extended).toBe(false);
  });

  it("uses the extended close time as the trigger window for later bids", () => {
    const { a, b } = suppliers();
    const rfq = makeRfq(); // close +10
    now = BASE + 6 * MINUTE;
    expect(submitBid(rfq.rfq.id, a.id, 100).extension.extended).toBe(true); // closes +15

    now = BASE + 11 * MINUTE; // inside new window (+10 .. +15)
    const second = submitBid(rfq.rfq.id, b.id, 95);
    expect(second.extension.extended).toBe(true);
    expect(second.rfq.bidCloseAt).toBe(iso(BASE + 20 * MINUTE));
    expect(service.getRfqDetail(rfq.rfq.id).rfq.extensionCount).toBe(2);
  });
});

describe("forced close", () => {
  it("caps an extension at the forced close time", () => {
    const { a, b } = suppliers();
    const rfq = makeRfq({ forcedCloseAt: iso(BASE + 12 * MINUTE) }); // close +10

    now = BASE + 8 * MINUTE;
    const first = submitBid(rfq.rfq.id, a.id, 100);
    expect(first.extension.extended).toBe(true);
    expect(first.extension.cappedByForcedClose).toBe(true);
    expect(first.extension.addedMinutes).toBe(2);
    expect(first.rfq.bidCloseAt).toBe(iso(BASE + 12 * MINUTE));

    // Close time is now exactly the forced close time: no further extension.
    now = BASE + 11 * MINUTE;
    const second = submitBid(rfq.rfq.id, b.id, 90);
    expect(second.extension.extended).toBe(false);
    expect(second.rfq.bidCloseAt).toBe(iso(BASE + 12 * MINUTE));
  });

  it("force-closes the auction at the forced close time and rejects bids", () => {
    const { a } = suppliers();
    const rfq = makeRfq({ forcedCloseAt: iso(BASE + 12 * MINUTE) });

    now = BASE + 8 * MINUTE;
    submitBid(rfq.rfq.id, a.id, 100);

    now = BASE + 13 * MINUTE;
    const sweep = service.refreshExpiredAuctions();
    expect(sweep.closed).toBe(1);

    const detail = service.getRfqDetail(rfq.rfq.id);
    expect(detail.rfq.status).toBe("FORCE_CLOSED");
    expect(detail.events.some((event) => event.type === "AUCTION_FORCE_CLOSED")).toBe(true);

    now = BASE + 14 * MINUTE;
    expect(() => submitBid(rfq.rfq.id, a.id, 80)).toThrowError(/force closed/i);
  });

  it("closes normally when the close time passes before the forced close", () => {
    const rfq = makeRfq({ forcedCloseAt: iso(BASE + 60 * MINUTE) });
    now = BASE + 11 * MINUTE;
    service.refreshExpiredAuctions();
    expect(service.getRfqDetail(rfq.rfq.id).rfq.status).toBe("CLOSED");
  });

  it("keeps a normal close as CLOSED even if the sweep runs after the forced close", () => {
    const rfq = makeRfq({ forcedCloseAt: iso(BASE + 120 * MINUTE) });
    now = BASE + 121 * MINUTE;
    service.refreshExpiredAuctions();
    expect(service.getRfqDetail(rfq.rfq.id).rfq.status).toBe("CLOSED");
  });
});

describe("bid validation", () => {
  it("rejects a quote validity date in the past", () => {
    const { a } = suppliers();
    const rfq = makeRfq();
    now = BASE + 1 * MINUTE;

    expect(() =>
      service.placeBid(rfq.rfq.id, {
        supplierId: a.id,
        freightCharges: 100,
        originCharges: 0,
        destinationCharges: 0,
        transitDays: 4,
        validityDate: "2026-05-01",
        notes: null
      })
    ).toThrowError(/past/);
  });

  it("rejects a zero-value bid", () => {
    const { a } = suppliers();
    const rfq = makeRfq();
    now = BASE + 1 * MINUTE;

    expect(() =>
      service.placeBid(rfq.rfq.id, {
        supplierId: a.id,
        freightCharges: 0,
        originCharges: 0,
        destinationCharges: 0,
        transitDays: 4,
        validityDate: "2026-12-31",
        notes: null
      })
    ).toThrowError(/greater than zero/);
  });
});
