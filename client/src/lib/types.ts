export type RfqStatus = "SCHEDULED" | "ACTIVE" | "CLOSED" | "FORCE_CLOSED";

export interface TriggerFlags {
  bidReceived: boolean;
  anyRankChange: boolean;
  l1Change: boolean;
}

export interface Rfq {
  id: string;
  refNo: string;
  name: string;
  description: string | null;
  auctionType: "BRITISH";
  currency: string;
  bidStartAt: string;
  bidCloseAt: string;
  forcedCloseAt: string;
  pickupDate: string | null;
  status: RfqStatus;
  createdAt: string;
  triggerWindowMinutes: number;
  extensionMinutes: number;
  triggers: TriggerFlags;
  lowestBid: number | null;
  lowestBidder: string | null;
  bidCount: number;
  supplierCount: number;
  extensionCount: number;
}

export interface RankedSupplier {
  supplierId: string;
  supplierName: string;
  bestBidId: string;
  total: number;
  submittedAt: string;
  position: number;
  rankLabel: string;
}

export interface Bid {
  id: string;
  supplierId: string;
  supplierName: string;
  freightCharges: number;
  originCharges: number;
  destinationCharges: number;
  totalAmount: number;
  transitDays: number;
  validityDate: string;
  notes: string | null;
  createdAt: string;
  isBestOfSupplier: boolean;
  rankLabel: string | null;
}

export interface AuctionEvent {
  id: string;
  type:
    | "RFQ_CREATED"
    | "AUCTION_STARTED"
    | "BID_SUBMITTED"
    | "AUCTION_EXTENDED"
    | "AUCTION_CLOSED"
    | "AUCTION_FORCE_CLOSED";
  message: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface RfqDetail {
  rfq: Rfq;
  ranking: RankedSupplier[];
  bids: Bid[];
  events: AuctionEvent[];
}

export interface Supplier {
  id: string;
  name: string;
  email: string | null;
  createdAt: string;
}

export interface BidSubmission {
  bid: Bid;
  rfq: Rfq;
  ranking: RankedSupplier[];
  extension: {
    extended: boolean;
    reasons: string[];
    previousCloseAt: string | null;
    newCloseAt: string | null;
    addedMinutes: number;
    cappedByForcedClose: boolean;
  };
}

export interface CreateRfqPayload {
  name: string;
  description?: string;
  currency: string;
  bidStartAt: string;
  bidCloseAt: string;
  forcedCloseAt: string;
  pickupDate?: string;
  triggerWindowMinutes: number;
  extensionMinutes: number;
  triggers: TriggerFlags;
}

export interface PlaceBidPayload {
  supplierId: string;
  freightCharges: number;
  originCharges: number;
  destinationCharges: number;
  transitDays: number;
  validityDate: string;
  notes?: string;
}
