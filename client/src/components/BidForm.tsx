import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { formatMoney, toDateInput } from "../lib/format";
import type { BidSubmission, Rfq, Supplier } from "../lib/types";
import { useCountdownState } from "./Countdown";

interface BidFormProps {
  rfq: Rfq;
  onBidPlaced: (submission: BidSubmission) => void;
}

export function BidForm({ rfq, onBidPlaced }: BidFormProps) {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [loadingSuppliers, setLoadingSuppliers] = useState(true);
  const [showNewSupplier, setShowNewSupplier] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState("");
  const [charges, setCharges] = useState({ freight: "", origin: "", destination: "" });
  const [transitDays, setTransitDays] = useState("7");
  const [validityDate, setValidityDate] = useState(toDateInput(new Date(Date.now() + 30 * 86_400_000)));
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [creatingSupplier, setCreatingSupplier] = useState(false);

  const { isWindowOpen, remaining } = useCountdownState(rfq.bidCloseAt, rfq.triggerWindowMinutes);
  const isActive = rfq.status === "ACTIVE";

  useEffect(() => {
    let cancelled = false;
    api
      .listSuppliers()
      .then((list) => {
        if (cancelled) return;
        setSuppliers(list);
        if (list.length > 0) setSupplierId((current) => current || list[0].id);
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Could not load suppliers");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSuppliers(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const total =
    (Number(charges.freight) || 0) +
    (Number(charges.origin) || 0) +
    (Number(charges.destination) || 0);

  const anyTrigger = rfq.triggers.bidReceived || rfq.triggers.anyRankChange || rfq.triggers.l1Change;

  async function handleAddSupplier() {
    if (newSupplierName.trim().length < 2) {
      setError("Supplier name must be at least 2 characters.");
      return;
    }
    setCreatingSupplier(true);
    setError(null);
    try {
      const supplier = await api.createSupplier({ name: newSupplierName.trim() });
      setSuppliers((prev) => [...prev, supplier]);
      setSupplierId(supplier.id);
      setNewSupplierName("");
      setShowNewSupplier(false);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not add supplier");
    } finally {
      setCreatingSupplier(false);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    if (!supplierId) {
      setError("Select the supplier you are bidding for.");
      return;
    }
    if (total <= 0) {
      setError("The total bid must be greater than zero.");
      return;
    }
    const transit = Number(transitDays);
    if (!Number.isInteger(transit) || transit < 1 || transit > 365) {
      setError("Transit time must be a whole number between 1 and 365 days.");
      return;
    }
    if (!validityDate) {
      setError("Set the quote validity date.");
      return;
    }

    setSubmitting(true);
    try {
      const submission = await api.placeBid(rfq.id, {
        supplierId,
        freightCharges: Number(charges.freight) || 0,
        originCharges: Number(charges.origin) || 0,
        destinationCharges: Number(charges.destination) || 0,
        transitDays: transit,
        validityDate,
        notes: notes.trim() || undefined
      });
      setCharges({ freight: "", origin: "", destination: "" });
      setNotes("");
      onBidPlaced(submission);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not submit bid");
    } finally {
      setSubmitting(false);
    }
  }

  if (!isActive) {
    return (
      <section className="card bid-card">
        <div className="card-head">
          <div>
            <span className="eyebrow">Supplier desk</span>
            <h2>Bidding closed</h2>
          </div>
        </div>
        <div className={`notice ${rfq.status === "FORCE_CLOSED" ? "notice-danger" : "notice-neutral"}`}>
          <strong>
            {rfq.status === "FORCE_CLOSED"
              ? "This auction was force closed."
              : rfq.status === "SCHEDULED"
                ? "Bidding has not opened yet."
                : "This auction is closed."}
          </strong>
          <p>
            {rfq.status === "SCHEDULED"
              ? `Bids open on ${new Date(rfq.bidStartAt).toLocaleString()}.`
              : "New bids are no longer accepted for this RFQ."}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="card bid-card">
      <div className="card-head">
        <div>
          <span className="eyebrow">Supplier desk</span>
          <h2>Place a bid</h2>
        </div>
        <span className={`live-pill ${remaining < 60_000 ? "is-urgent" : ""}`}>
          <span className="live-dot" /> {rfq.bidCount} bids
        </span>
      </div>

      {isWindowOpen && anyTrigger && (
        <div className="notice notice-warning">
          <strong>Trigger window is open</strong>
          <p>
            Bids placed in the last {rfq.triggerWindowMinutes} minutes can extend the close time by{" "}
            {rfq.extensionMinutes} min — never beyond the forced close.
          </p>
        </div>
      )}

      {!anyTrigger && (
        <div className="notice notice-neutral">
          <strong>Fixed close auction</strong>
          <p>No extension triggers are enabled for this RFQ.</p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="bid-form">
        <div className="field">
          <div className="field-label-row">
            <label htmlFor="supplier">Carrier / supplier</label>
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setShowNewSupplier((value) => !value);
                setError(null);
              }}
            >
              {showNewSupplier ? "Cancel" : "+ New supplier"}
            </button>
          </div>
          <select
            id="supplier"
            value={supplierId}
            onChange={(event) => setSupplierId(event.target.value)}
            disabled={loadingSuppliers || showNewSupplier}
          >
            {suppliers.length === 0 && <option value="">No suppliers yet</option>}
            {suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name}
              </option>
            ))}
          </select>
        </div>

        {showNewSupplier && (
          <div className="inline-add">
            <input
              value={newSupplierName}
              onChange={(event) => setNewSupplierName(event.target.value)}
              placeholder="New supplier / carrier name"
              maxLength={80}
              autoFocus
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleAddSupplier}
              disabled={creatingSupplier}
            >
              {creatingSupplier ? "Adding…" : "Add"}
            </button>
          </div>
        )}

        <div className="field-group">
          <div className="field">
            <label htmlFor="freight">Freight charges ({rfq.currency})</label>
            <input
              id="freight"
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={charges.freight}
              onChange={(event) => setCharges({ ...charges, freight: event.target.value })}
              placeholder="0.00"
            />
          </div>
          <div className="field">
            <label htmlFor="origin">Origin charges ({rfq.currency})</label>
            <input
              id="origin"
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={charges.origin}
              onChange={(event) => setCharges({ ...charges, origin: event.target.value })}
              placeholder="0.00"
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="destination">Destination charges ({rfq.currency})</label>
          <input
            id="destination"
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={charges.destination}
            onChange={(event) => setCharges({ ...charges, destination: event.target.value })}
            placeholder="0.00"
          />
        </div>

        <div className="total-preview">
          <span>Total bid</span>
          <strong>{formatMoney(total, rfq.currency)}</strong>
        </div>

        <div className="field-group">
          <div className="field">
            <label htmlFor="transit">Transit time (days)</label>
            <input
              id="transit"
              type="number"
              min="1"
              max="365"
              step="1"
              value={transitDays}
              onChange={(event) => setTransitDays(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="validity">Quote validity</label>
            <input
              id="validity"
              type="date"
              value={validityDate}
              onChange={(event) => setValidityDate(event.target.value)}
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="notes">Notes (optional)</label>
          <textarea
            id="notes"
            rows={2}
            value={notes}
            maxLength={500}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Transit terms, surcharges, assumptions…"
          />
        </div>

        {error && <div className="form-error">{error}</div>}

        <button type="submit" className="btn btn-primary btn-block" disabled={submitting || loadingSuppliers}>
          {submitting ? "Submitting bid…" : `Submit bid · ${formatMoney(total, rfq.currency)}`}
        </button>
        <p className="form-hint">
          Bids are ranked by total price. A bid can trigger an extension only inside the last{" "}
          {rfq.triggerWindowMinutes} minutes.
        </p>
      </form>
    </section>
  );
}
