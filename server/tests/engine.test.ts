import { describe, expect, it } from "vitest";
import {
  evaluateExtension,
  hasAnyRankChange,
  hasL1Change,
  isInsideTriggerWindow,
  rankSuppliers,
  snapshotRanking,
  type RankableBid,
  type RankSnapshot,
  type TriggerConfig
} from "../src/auction/engine.js";

const base = Date.parse("2026-06-01T12:00:00.000Z");

const bid = (id: string, supplierId: string, total: number, offsetMinutes = 0): RankableBid => ({
  bidId: id,
  supplierId,
  supplierName: `Supplier ${supplierId}`,
  total,
  submittedAt: base + offsetMinutes * 60_000
});

const allTriggers: TriggerConfig = { bidReceived: true, anyRankChange: true, l1Change: true };
const noTriggers: TriggerConfig = { bidReceived: false, anyRankChange: false, l1Change: false };

const empty: RankSnapshot = { positions: {}, l1: null, order: [] };

describe("rankSuppliers", () => {
  it("ranks each supplier by their lowest bid (L1, L2, ...)", () => {
    const ranked = rankSuppliers([
      bid("b1", "a", 120),
      bid("b2", "b", 100),
      bid("b3", "a", 90),
      bid("b4", "c", 110)
    ]);

    expect(ranked.map((entry) => [entry.supplierId, entry.total, entry.rankLabel])).toEqual([
      ["a", 90, "L1"],
      ["b", 100, "L2"],
      ["c", 110, "L3"]
    ]);
    expect(ranked[0].bestBidId).toBe("b3");
  });

  it("breaks ties by earlier submission and keeps positions strict", () => {
    const ranked = rankSuppliers([bid("b1", "a", 100, 5), bid("b2", "b", 100, 1)]);
    expect(ranked.map((entry) => entry.supplierId)).toEqual(["b", "a"]);
    expect(ranked.map((entry) => entry.rankLabel)).toEqual(["L1", "L2"]);
  });
});

describe("trigger helpers", () => {
  const closeAt = base + 10 * 60_000;

  it("detects the trigger window boundaries", () => {
    expect(isInsideTriggerWindow(closeAt - 5 * 60_000, closeAt, 5)).toBe(true);
    expect(isInsideTriggerWindow(closeAt - 5 * 60_000 - 1, closeAt, 5)).toBe(false);
    expect(isInsideTriggerWindow(closeAt, closeAt, 5)).toBe(false);
  });

  it("detects any rank change and L1 changes independently", () => {
    const before = snapshotRanking(rankSuppliers([bid("1", "a", 100), bid("2", "b", 110)]));
    const after = snapshotRanking(rankSuppliers([bid("1", "a", 100), bid("2", "b", 110), bid("3", "c", 105)]));

    expect(hasAnyRankChange(before, after)).toBe(true);
    expect(hasL1Change(before, after)).toBe(false);
  });
});

describe("evaluateExtension", () => {
  const closeAt = base + 10 * 60_000;
  const forcedCloseAt = base + 60 * 60_000;

  const params = (overrides: Record<string, unknown> = {}) => ({
    now: closeAt - 2 * 60_000,
    closeAt,
    forcedCloseAt,
    triggerWindowMinutes: 5,
    extensionMinutes: 5,
    triggers: allTriggers,
    before: empty,
    after: snapshotRanking(rankSuppliers([bid("1", "a", 100)])),
    ...overrides
  });

  it("extends when a bid arrives inside the trigger window", () => {
    const decision = evaluateExtension(params());
    expect(decision).not.toBeNull();
    expect(decision!.newCloseAt).toBe(closeAt + 5 * 60_000);
    expect(decision!.addedMinutes).toBe(5);
    expect(decision!.reasons).toContain("BID_RECEIVED");
  });

  it("does not extend when the bid arrives before the trigger window", () => {
    expect(evaluateExtension(params({ now: closeAt - 6 * 60_000 }))).toBeNull();
  });

  it("does not extend when no configured trigger fires", () => {
    const before = snapshotRanking(rankSuppliers([bid("1", "a", 100)]));
    const after = snapshotRanking(rankSuppliers([bid("1", "a", 100), bid("2", "b", 90)]));
    const decision = evaluateExtension(
      params({ triggers: noTriggers, before, after, now: closeAt - 60_000 })
    );
    expect(decision).toBeNull();
  });

  it("supports L1-only and any-rank-change triggers separately", () => {
    const before = snapshotRanking(rankSuppliers([bid("1", "a", 100), bid("2", "b", 110)]));
    const middleMoves = snapshotRanking(
      rankSuppliers([bid("1", "a", 100), bid("2", "b", 110), bid("3", "c", 105)])
    );
    const l1Moves = snapshotRanking(
      rankSuppliers([bid("1", "a", 100), bid("2", "b", 110), bid("3", "c", 90)])
    );

    const l1Only = { bidReceived: false, anyRankChange: false, l1Change: true };
    expect(
      evaluateExtension(params({ triggers: l1Only, before, after: middleMoves, now: closeAt - 60_000 }))
    ).toBeNull();
    expect(
      evaluateExtension(params({ triggers: l1Only, before, after: l1Moves, now: closeAt - 60_000 }))
    ).not.toBeNull();

    const anyRank = { bidReceived: false, anyRankChange: true, l1Change: false };
    expect(
      evaluateExtension(params({ triggers: anyRank, before, after: middleMoves, now: closeAt - 60_000 }))
    ).not.toBeNull();
  });

  it("never extends beyond the forced close time", () => {
    const decision = evaluateExtension(
      params({ forcedCloseAt: closeAt + 2 * 60_000, now: closeAt - 60_000 })
    );
    expect(decision).not.toBeNull();
    expect(decision!.newCloseAt).toBe(closeAt + 2 * 60_000);
    expect(decision!.addedMinutes).toBe(2);
    expect(decision!.cappedByForcedClose).toBe(true);
  });

  it("does not extend when the close time already equals the forced close time", () => {
    expect(
      evaluateExtension(params({ closeAt: forcedCloseAt, now: forcedCloseAt - 60_000 }))
    ).toBeNull();
  });
});
