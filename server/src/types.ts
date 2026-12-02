export type RfqStatus = "SCHEDULED" | "ACTIVE" | "CLOSED" | "FORCE_CLOSED";

export interface TriggerFlagsDto {
  bidReceived: boolean;
  anyRankChange: boolean;
  l1Change: boolean;
}

export interface RfqDto {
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
  triggers: TriggerFlagsDto;
  lowestBid: number | null;
  lowestBidder: string | null;
  bidCount: number;
  supplierCount: number;
  extensionCount: number;
}

export interface RankedSupplierDto {
  supplierId: string;
  supplierName: string;
  bestBidId: string;
  total: number;
  submittedAt: string;
  position: number;
  rankLabel: string;
}

export interface BidDto {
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

export interface AuctionEventDto {
  id: string;
  type: string;
  message: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface RfqDetailDto {
  rfq: RfqDto;
  ranking: RankedSupplierDto[];
  bids: BidDto[];
  events: AuctionEventDto[];
}

export interface SupplierDto {
  id: string;
  name: string;
  email: string | null;
  createdAt: string;
}

export interface BidSubmissionDto {
  bid: BidDto;
  rfq: RfqDto;
  ranking: RankedSupplierDto[];
  extension: {
    extended: boolean;
    reasons: string[];
    previousCloseAt: string | null;
    newCloseAt: string | null;
    addedMinutes: number;
    cappedByForcedClose: boolean;
  };
}
