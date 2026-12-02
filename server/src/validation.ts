import { z } from "zod";

const isoDateTime = z
  .string()
  .datetime({ offset: true, message: "Must be an ISO-8601 date-time with a timezone offset" });

const money = z
  .number({ invalid_type_error: "Must be a number" })
  .finite()
  .min(0, "Charges cannot be negative")
  .max(100_000_000, "Charge is unrealistically large");

export const createRfqSchema = z
  .object({
    name: z.string().trim().min(3, "RFQ name must be at least 3 characters").max(120),
    description: z.string().trim().max(1000).optional(),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{3}$/, "Currency must be a 3-letter ISO code")
      .default("USD"),
    bidStartAt: isoDateTime,
    bidCloseAt: isoDateTime,
    forcedCloseAt: isoDateTime,
    pickupDate: z.string().trim().max(40).optional().nullable(),
    triggerWindowMinutes: z.number().int().min(1).max(1440),
    extensionMinutes: z.number().int().min(1).max(240),
    triggers: z
      .object({
        bidReceived: z.boolean().default(true),
        anyRankChange: z.boolean().default(true),
        l1Change: z.boolean().default(true)
      })
      .default({ bidReceived: true, anyRankChange: true, l1Change: true })
  })
  .superRefine((value, ctx) => {
    const start = Date.parse(value.bidStartAt);
    const close = Date.parse(value.bidCloseAt);
    const forced = Date.parse(value.forcedCloseAt);

    if (!(start < close)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["bidCloseAt"],
        message: "Bid close time must be after bid start time"
      });
    }
    if (!(close < forced)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["forcedCloseAt"],
        message: "Forced bid close time must be after bid close time"
      });
    }
  });

export type CreateRfqInput = z.infer<typeof createRfqSchema>;

export const createSupplierSchema = z.object({
  name: z.string().trim().min(2, "Supplier name is too short").max(80),
  email: z.string().trim().email("Invalid email").max(120).optional().nullable()
});

export const placeBidSchema = z.object({
  supplierId: z.string().trim().min(1, "Select a supplier"),
  freightCharges: money,
  originCharges: money,
  destinationCharges: money,
  transitDays: z.number().int().min(1, "Transit time must be at least 1 day").max(365),
  validityDate: z.string().trim().min(1, "Quote validity is required").max(40),
  notes: z.string().trim().max(500).optional().nullable()
});

export type PlaceBidInput = z.infer<typeof placeBidSchema>;
