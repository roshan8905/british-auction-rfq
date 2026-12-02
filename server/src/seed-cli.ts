import { createDatabase } from "./db.js";
import { seedDemoData } from "./seed.js";

const db = createDatabase();
const seeded = seedDemoData(db);

if (seeded) {
  console.log("Seeded demo auction data.");
} else {
  console.log("Database already contains RFQs — nothing to seed.");
}

const counts = db
  .prepare(
    `SELECT
       (SELECT COUNT(*) FROM rfqs) AS rfqs,
       (SELECT COUNT(*) FROM bids) AS bids,
       (SELECT COUNT(*) FROM auction_events) AS events`
  )
  .get();
console.log("Current data:", counts);
db.close();
