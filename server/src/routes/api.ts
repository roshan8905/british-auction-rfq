import { Router } from "express";
import type { z } from "zod";
import type { AuctionService } from "../auction/service.js";
import { HttpError } from "../errors.js";
import type { RfqStatus } from "../types.js";
import { createRfqSchema, createSupplierSchema, placeBidSchema } from "../validation.js";

const STATUSES: RfqStatus[] = ["SCHEDULED", "ACTIVE", "CLOSED", "FORCE_CLOSED"];

function parseBody<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new HttpError(
      400,
      first ? `${first.path.join(".") || "request"}: ${first.message}` : "Invalid request body",
      "VALIDATION_ERROR",
      result.error.flatten()
    );
  }
  return result.data;
}

export function createApiRouter(service: AuctionService): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "british-auction-rfq", time: new Date().toISOString() });
  });

  router.get("/suppliers", (_req, res) => {
    res.json({ suppliers: service.listSuppliers() });
  });

  router.post("/suppliers", (req, res) => {
    const input = parseBody(createSupplierSchema, req.body);
    res.status(201).json({ supplier: service.createSupplier(input) });
  });

  router.get("/rfqs", (req, res) => {
    const statusQuery = typeof req.query.status === "string" ? req.query.status.toUpperCase() : undefined;
    if (statusQuery && !STATUSES.includes(statusQuery as RfqStatus)) {
      throw new HttpError(400, `status must be one of ${STATUSES.join(", ")}`, "VALIDATION_ERROR");
    }
    res.json({ rfqs: service.listRfqs(statusQuery as RfqStatus | undefined) });
  });

  router.post("/rfqs", (req, res) => {
    const input = parseBody(createRfqSchema, req.body);
    res.status(201).json(service.createRfq(input));
  });

  router.get("/rfqs/:id", (req, res) => {
    res.json(service.getRfqDetail(req.params.id));
  });

  router.post("/rfqs/:id/bids", (req, res) => {
    const input = parseBody(placeBidSchema, req.body);
    res.status(201).json(service.placeBid(req.params.id, input));
  });

  return router;
}
