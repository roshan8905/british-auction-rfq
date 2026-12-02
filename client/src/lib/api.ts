import type {
  BidSubmission,
  CreateRfqPayload,
  PlaceBidPayload,
  Rfq,
  RfqDetail,
  Supplier
} from "./types";

const API_BASE = import.meta.env.VITE_API_BASE ?? "/api";

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, message: string, code = "REQUEST_ERROR", details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {})
      }
    });
  } catch {
    throw new ApiError(0, "Cannot reach the API. Is the server running?", "NETWORK_ERROR");
  }

  const text = await response.text();
  const payload = text ? (JSON.parse(text) as unknown) : null;

  if (!response.ok) {
    const error = (payload as { error?: { message?: string; code?: string; details?: unknown } } | null)?.error;
    throw new ApiError(
      response.status,
      error?.message ?? `Request failed with status ${response.status}`,
      error?.code ?? "REQUEST_ERROR",
      error?.details
    );
  }

  return payload as T;
}

export const api = {
  listRfqs(status?: string): Promise<Rfq[]> {
    const query = status ? `?status=${encodeURIComponent(status)}` : "";
    return request<{ rfqs: Rfq[] }>(`/rfqs${query}`).then((data) => data.rfqs);
  },

  getRfq(id: string): Promise<RfqDetail> {
    return request<RfqDetail>(`/rfqs/${encodeURIComponent(id)}`);
  },

  createRfq(payload: CreateRfqPayload): Promise<RfqDetail> {
    return request<RfqDetail>("/rfqs", { method: "POST", body: JSON.stringify(payload) });
  },

  placeBid(rfqId: string, payload: PlaceBidPayload): Promise<BidSubmission> {
    return request<BidSubmission>(`/rfqs/${encodeURIComponent(rfqId)}/bids`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  listSuppliers(): Promise<Supplier[]> {
    return request<{ suppliers: Supplier[] }>("/suppliers").then((data) => data.suppliers);
  },

  createSupplier(payload: { name: string; email?: string }): Promise<Supplier> {
    return request<{ supplier: Supplier }>("/suppliers", {
      method: "POST",
      body: JSON.stringify(payload)
    }).then((data) => data.supplier);
  }
};
