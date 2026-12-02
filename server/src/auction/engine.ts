/**
 * Pure British-auction rules.
 *
 * Keeping the extension logic free of database / HTTP concerns makes it easy
 * to unit test and to reason about the two hard invariants:
 *   1. Extensions only happen inside the trigger window.
 *   2. The close time can never move past the forced close time.
 */

export interface RankableBid {
  bidId: string;
  supplierId: string;
  supplierName: string;
  total: number;
  submittedAt: number;
}

export interface RankedSupplier {
  supplierId: string;
  supplierName: string;
  bestBidId: string;
  total: number;
  submittedAt: number;
  /** Strict 1-based position: L1, L2, L3 ... */
  position: number;
  rankLabel: string;
}

export interface RankSnapshot {
  /** supplierId -> strict position (1-based) */
  positions: Record<string, number>;
  /** supplierId at position 1, or null when there are no bids */
  l1: string | null;
  order: string[];
}

export interface TriggerConfig {
  bidReceived: boolean;
  anyRankChange: boolean;
  l1Change: boolean;
}

export type ExtensionReason = "BID_RECEIVED" | "RANK_CHANGE" | "L1_CHANGE";

export interface ExtensionInput {
  now: number;
  closeAt: number;
  forcedCloseAt: number;
  triggerWindowMinutes: number;
  extensionMinutes: number;
  triggers: TriggerConfig;
  before: RankSnapshot;
  after: RankSnapshot;
}

export interface ExtensionDecision {
  reasons: ExtensionReason[];
  previousCloseAt: number;
  newCloseAt: number;
  addedMinutes: number;
  cappedByForcedClose: boolean;
}

const MINUTE = 60_000;

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Ranks each supplier by their best (lowest) bid. Ties are broken by the
 * earlier submission, then by bid id, keeping positions strict and
 * deterministic (L1, L2, L3 — one supplier per position).
 */
export function rankSuppliers(bids: RankableBid[]): RankedSupplier[] {
  const bestBySupplier = new Map<string, RankableBid>();

  for (const bid of bids) {
    const current = bestBySupplier.get(bid.supplierId);
    if (!current || isBetterBid(bid, current)) {
      bestBySupplier.set(bid.supplierId, bid);
    }
  }

  const ordered = [...bestBySupplier.values()].sort((a, b) => {
    if (a.total !== b.total) return a.total - b.total;
    if (a.submittedAt !== b.submittedAt) return a.submittedAt - b.submittedAt;
    return a.bidId.localeCompare(b.bidId);
  });

  return ordered.map((bid, index) => ({
    supplierId: bid.supplierId,
    supplierName: bid.supplierName,
    bestBidId: bid.bidId,
    total: bid.total,
    submittedAt: bid.submittedAt,
    position: index + 1,
    rankLabel: `L${index + 1}`
  }));
}

function isBetterBid(candidate: RankableBid, current: RankableBid): boolean {
  if (candidate.total !== current.total) return candidate.total < current.total;
  if (candidate.submittedAt !== current.submittedAt) return candidate.submittedAt < current.submittedAt;
  return candidate.bidId.localeCompare(current.bidId) < 0;
}

export function snapshotRanking(ranked: RankedSupplier[]): RankSnapshot {
  const positions: Record<string, number> = {};
  for (const entry of ranked) positions[entry.supplierId] = entry.position;
  return {
    positions,
    l1: ranked[0]?.supplierId ?? null,
    order: ranked.map((entry) => entry.supplierId)
  };
}

export function hasAnyRankChange(before: RankSnapshot, after: RankSnapshot): boolean {
  const suppliers = new Set([...Object.keys(before.positions), ...Object.keys(after.positions)]);
  for (const supplier of suppliers) {
    if (before.positions[supplier] !== after.positions[supplier]) return true;
  }
  return false;
}

export function hasL1Change(before: RankSnapshot, after: RankSnapshot): boolean {
  return before.l1 !== after.l1;
}

export function isInsideTriggerWindow(now: number, closeAt: number, triggerWindowMinutes: number): boolean {
  const windowStart = closeAt - triggerWindowMinutes * MINUTE;
  return now >= windowStart && now < closeAt;
}

/**
 * Decides whether a bid should extend the auction.
 * Returns null when no extension applies.
 */
export function evaluateExtension(input: ExtensionInput): ExtensionDecision | null {
  const {
    now,
    closeAt,
    forcedCloseAt,
    triggerWindowMinutes,
    extensionMinutes,
    triggers,
    before,
    after
  } = input;

  if (!isInsideTriggerWindow(now, closeAt, triggerWindowMinutes)) return null;

  const reasons: ExtensionReason[] = [];

  if (triggers.bidReceived) {
    reasons.push("BID_RECEIVED");
  }
  if (triggers.anyRankChange && hasAnyRankChange(before, after)) {
    reasons.push("RANK_CHANGE");
  }
  if (triggers.l1Change && hasL1Change(before, after)) {
    reasons.push("L1_CHANGE");
  }

  if (reasons.length === 0) return null;

  const proposedCloseAt = closeAt + extensionMinutes * MINUTE;
  const newCloseAt = Math.min(proposedCloseAt, forcedCloseAt);

  if (newCloseAt <= closeAt) return null;

  const addedMinutes = Math.round(((newCloseAt - closeAt) / MINUTE) * 100) / 100;

  return {
    reasons,
    previousCloseAt: closeAt,
    newCloseAt,
    addedMinutes,
    cappedByForcedClose: newCloseAt < proposedCloseAt
  };
}
