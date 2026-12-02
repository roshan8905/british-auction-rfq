import type { DB } from "./db.js";
import { AuctionService } from "./auction/service.js";

/**
 * Seeds a small, self-explanatory demo dataset the first time the server runs.
 * Times are relative to "now" so the active auctions stay useful for a live demo:
 *
 *   1. Warehousing         — force closed
 *   2. Express courier     — closed with two recorded extensions
 *   3. Ocean freight       — active, trigger window already open
 *   4. Air cargo           — active, L1-only trigger configuration
 *   5. Bulk cargo          — scheduled (bidding opens shortly)
 */
export function seedDemoData(db: DB): boolean {
  const existing = db.prepare("SELECT COUNT(*) AS count FROM rfqs").get() as { count: number };
  if (existing.count > 0) return false;

  const base = Date.now();
  let fakeNow = base;
  const service = new AuctionService(db, () => fakeNow);

  const at = (minutes: number) => new Date(base + minutes * 60_000).toISOString();
  const day = (days: number) => new Date(base + days * 86_400_000).toISOString().slice(0, 10);

  // ---------------------------------------------------------------- suppliers
  const supplier = (name: string, email: string) => service.createSupplier({ name, email });
  const maersk = supplier("Maersk Line", "bids@maersk.example");
  const msc = supplier("MSC", "bids@msc.example");
  const cma = supplier("CMA CGM", "bids@cma-cgm.example");
  const hapag = supplier("Hapag-Lloyd", "bids@hapag.example");
  const blueDart = supplier("Blue Dart Aviation", "bids@bluedart.example");
  const fedex = supplier("FedEx Express", "bids@fedex.example");
  const dhl = supplier("DHL Express", "bids@dhl.example");
  const safeStore = supplier("SafeStore Logistics", "bids@safestore.example");
  const delhivery = supplier("Delhivery", "bids@delhivery.example");
  const swift = supplier("SwiftShip", "bids@swiftship.example");
  supplier("Ecom Express", "bids@ecomexpress.example");
  supplier("Kuehne+Nagel", "bids@kuehne-nagel.example");

  const placeBid = (
    rfqId: string,
    supplierId: string,
    charges: { freight: number; origin: number; destination: number },
    transitDays: number,
    validityDays: number
  ) =>
    service.placeBid(rfqId, {
      supplierId,
      freightCharges: charges.freight,
      originCharges: charges.origin,
      destinationCharges: charges.destination,
      transitDays,
      validityDate: day(validityDays),
      notes: null
    });

  // 1) Force-closed auction: demonstrates the hard stop at the forced close time.
  fakeNow = base - 240 * 60_000;
  const warehouse = service.createRfq({
    name: "Warehousing — Mumbai Hub",
    description: "3PL storage and handling for the Mumbai distribution hub, 12-month contract.",
    currency: "USD",
    bidStartAt: at(-230),
    bidCloseAt: at(-130),
    forcedCloseAt: at(-100),
    pickupDate: day(14),
    triggerWindowMinutes: 10,
    extensionMinutes: 30,
    triggers: { bidReceived: true, anyRankChange: true, l1Change: true }
  });
  fakeNow = base - 220 * 60_000;
  placeBid(warehouse.rfq.id, safeStore.id, { freight: 9000, origin: 3200, destination: 2000 }, 1, 45);
  fakeNow = base - 210 * 60_000;
  placeBid(warehouse.rfq.id, delhivery.id, { freight: 8700, origin: 3100, destination: 2000 }, 2, 40);
  // L1 change inside the trigger window: the extension is capped at the forced close.
  fakeNow = base - 135 * 60_000;
  placeBid(warehouse.rfq.id, swift.id, { freight: 8900, origin: 2600, destination: 2000 }, 2, 42);

  // 2) Closed auction with two recorded time extensions.
  fakeNow = base - 130 * 60_000;
  service.refreshExpiredAuctions();
  const express = service.createRfq({
    name: "Express Courier — Mumbai → Delhi",
    description: "Same-day document and parcel courier service for the Delhi branch.",
    currency: "INR",
    bidStartAt: at(-120),
    bidCloseAt: at(-60),
    forcedCloseAt: at(20),
    pickupDate: day(3),
    triggerWindowMinutes: 15,
    extensionMinutes: 10,
    triggers: { bidReceived: true, anyRankChange: true, l1Change: true }
  });
  fakeNow = base - 100 * 60_000;
  placeBid(express.rfq.id, dhl.id, { freight: 600, origin: 140, destination: 150 }, 3, 30);
  fakeNow = base - 72 * 60_000;
  placeBid(express.rfq.id, blueDart.id, { freight: 560, origin: 135, destination: 150 }, 2, 30);
  fakeNow = base - 62 * 60_000;
  placeBid(express.rfq.id, dhl.id, { freight: 540, origin: 130, destination: 150 }, 2, 30);
  fakeNow = base - 35 * 60_000;
  service.refreshExpiredAuctions(); // express closes normally; warehouse force-closes

  // 3) Active ocean-freight auction. The trigger window is already open, so any
  //    qualifying bid placed by the reviewer extends the close time by 3 min.
  fakeNow = base - 30 * 60_000;
  const ocean = service.createRfq({
    name: "Ocean Freight — Shanghai → Rotterdam",
    description: "2 x 40ft containers, FCL, port-to-port. All charges to be quoted separately.",
    currency: "USD",
    bidStartAt: at(-25),
    bidCloseAt: at(15),
    forcedCloseAt: at(60),
    pickupDate: day(10),
    triggerWindowMinutes: 20,
    extensionMinutes: 3,
    triggers: { bidReceived: true, anyRankChange: true, l1Change: true }
  });
  fakeNow = base - 24 * 60_000;
  placeBid(ocean.rfq.id, cma.id, { freight: 1800, origin: 380, destination: 500 }, 28, 14);
  fakeNow = base - 23 * 60_000;
  placeBid(ocean.rfq.id, maersk.id, { freight: 1700, origin: 350, destination: 500 }, 26, 14);
  fakeNow = base - 22 * 60_000;
  placeBid(ocean.rfq.id, msc.id, { freight: 1650, origin: 340, destination: 500 }, 25, 14);
  fakeNow = base - 21 * 60_000;
  placeBid(ocean.rfq.id, hapag.id, { freight: 1670, origin: 340, destination: 500 }, 24, 14);

  // 4) Active air-cargo auction with the bid + L1-only trigger configuration.
  fakeNow = base - 15 * 60_000;
  const air = service.createRfq({
    name: "Air Cargo — Delhi → Frankfurt",
    description: "Weekly air freight of electronics; quote door-to-door charges.",
    currency: "USD",
    bidStartAt: at(-30),
    bidCloseAt: at(45),
    forcedCloseAt: at(180),
    pickupDate: day(5),
    triggerWindowMinutes: 10,
    extensionMinutes: 5,
    triggers: { bidReceived: true, anyRankChange: false, l1Change: true }
  });
  fakeNow = base - 14 * 60_000;
  placeBid(air.rfq.id, blueDart.id, { freight: 12000, origin: 3400, destination: 3000 }, 2, 21);
  fakeNow = base - 13 * 60_000;
  placeBid(air.rfq.id, fedex.id, { freight: 11800, origin: 3300, destination: 2850 }, 3, 21);

  // 5) Scheduled auction: bidding opens in 10 minutes.
  fakeNow = base - 5 * 60_000;
  service.createRfq({
    name: "Bulk Cargo — Chennai → Singapore",
    description: "Break-bulk shipment of auto components; scheduled auction.",
    currency: "USD",
    bidStartAt: at(10),
    bidCloseAt: at(70),
    forcedCloseAt: at(150),
    pickupDate: day(21),
    triggerWindowMinutes: 10,
    extensionMinutes: 5,
    triggers: { bidReceived: true, anyRankChange: false, l1Change: true }
  });

  fakeNow = base;
  service.refreshExpiredAuctions();

  return true;
}
