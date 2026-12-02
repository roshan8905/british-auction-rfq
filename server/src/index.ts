import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AuctionService } from "./auction/service.js";
import { createDatabase } from "./db.js";
import { HttpError } from "./errors.js";
import { createApiRouter } from "./routes/api.js";
import { seedDemoData } from "./seed.js";

const PORT = Number(process.env.PORT ?? 4000);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const db = createDatabase();
const service = new AuctionService(db);

if (process.env.SEED_DEMO !== "false") {
  const seeded = seedDemoData(db);
  if (seeded) console.log("🌱 Demo auction data seeded");
}

const app = express();
app.disable("x-powered-by");
app.use(cors());
app.use(express.json({ limit: "256kb" }));

app.use("/api", createApiRouter(service));

app.use("/api", (_req, _res, next) => {
  next(new HttpError(404, "API route not found", "NOT_FOUND"));
});

// Serve the built frontend (used in production / `npm run build && npm start`).
const clientDist = path.resolve(__dirname, "../../client/dist");
const indexHtml = path.join(clientDist, "index.html");
if (fs.existsSync(indexHtml)) {
  app.use(express.static(clientDist));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api")) return next();
    res.sendFile(indexHtml);
  });
}

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { message: err.message, code: err.code, details: err.details } });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { message: "Internal server error", code: "INTERNAL_ERROR" } });
});

// Keep auction status and close times honest even when nobody is polling.
const timer = setInterval(() => {
  try {
    const result = service.refreshExpiredAuctions();
    if (result.started || result.closed) {
      console.log(`⏱  auction sweep: ${result.started} started, ${result.closed} closed`);
    }
  } catch (error) {
    console.error("Auction sweep failed:", error);
  }
}, 1000);

const server = app.listen(PORT, () => {
  console.log(`🚀 BidForge API listening on http://localhost:${PORT}`);
});

function shutdown(): void {
  clearInterval(timer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
