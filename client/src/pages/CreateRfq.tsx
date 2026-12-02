import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import {
  formatDateTimeShort,
  minutesFromNow,
  toDateInput,
  toDateTimeLocal
} from "../lib/format";
import type { TriggerFlags } from "../lib/types";

interface FormState {
  name: string;
  description: string;
  currency: string;
  bidStartAt: string;
  bidCloseAt: string;
  forcedCloseAt: string;
  pickupDate: string;
  triggerWindowMinutes: string;
  extensionMinutes: string;
  triggers: TriggerFlags;
}

const CURRENCIES = ["USD", "EUR", "GBP", "INR", "SGD", "AED", "AUD"];

export function CreateRfq() {
  const navigate = useNavigate();
  const [form, setForm] = useState<FormState>(() => ({
    name: "",
    description: "",
    currency: "USD",
    bidStartAt: toDateTimeLocal(new Date()),
    bidCloseAt: toDateTimeLocal(minutesFromNow(30)),
    forcedCloseAt: toDateTimeLocal(minutesFromNow(90)),
    pickupDate: toDateInput(minutesFromNow(7 * 86_400_000)),
    triggerWindowMinutes: "10",
    extensionMinutes: "5",
    triggers: { bidReceived: true, anyRankChange: true, l1Change: true }
  }));
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function toggleTrigger(key: keyof TriggerFlags) {
    setForm((current) => ({
      ...current,
      triggers: { ...current.triggers, [key]: !current.triggers[key] }
    }));
  }

  const timing = useMemo(() => {
    const start = form.bidStartAt ? Date.parse(form.bidStartAt) : NaN;
    const close = form.bidCloseAt ? Date.parse(form.bidCloseAt) : NaN;
    const forced = form.forcedCloseAt ? Date.parse(form.forcedCloseAt) : NaN;
    const windowMinutes = Number(form.triggerWindowMinutes);
    const extensionMinutes = Number(form.extensionMinutes);
    const windowOpens =
      Number.isFinite(close) && Number.isFinite(windowMinutes) && windowMinutes > 0
        ? close - windowMinutes * 60_000
        : NaN;
    const durationMinutes =
      Number.isFinite(start) && Number.isFinite(close) ? Math.round((close - start) / 60_000) : 0;

    return { start, close, forced, windowMinutes, extensionMinutes, windowOpens, durationMinutes };
  }, [form.bidStartAt, form.bidCloseAt, form.forcedCloseAt, form.triggerWindowMinutes, form.extensionMinutes]);

  const warnings = useMemo(() => {
    const list: string[] = [];
    if (!Number.isFinite(timing.start) || !Number.isFinite(timing.close) || !Number.isFinite(timing.forced)) {
      return list;
    }
    if (timing.start >= timing.close) list.push("Bid close must be after bid start.");
    if (timing.close >= timing.forced) list.push("Forced close must be after bid close.");
    if (timing.close <= Date.now()) list.push("Bid close must be in the future.");
    if (Number.isFinite(timing.windowOpens) && timing.windowOpens < timing.start && timing.durationMinutes > 0) {
      list.push(
        `The ${timing.windowMinutes}-minute trigger window starts before bidding opens — every bid will qualify.`
      );
    }
    const extensionGap = Math.round((timing.forced - timing.close) / 60_000);
    if (
      Number.isFinite(timing.extensionMinutes) &&
      timing.extensionMinutes > 0 &&
      extensionGap > 0 &&
      timing.extensionMinutes > extensionGap
    ) {
      list.push(
        `There are only ${extensionGap} min between bid close and forced close, so extensions will be capped.`
      );
    }
    return list;
  }, [timing]);

  const noneSelected =
    !form.triggers.bidReceived && !form.triggers.anyRankChange && !form.triggers.l1Change;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    if (form.name.trim().length < 3) {
      setError("RFQ name must be at least 3 characters.");
      return;
    }
    if (Number.isNaN(timing.start) || Number.isNaN(timing.close) || Number.isNaN(timing.forced)) {
      setError("Enter valid bid start, bid close and forced close date-times.");
      return;
    }
    if (!(timing.start < timing.close)) {
      setError("Bid close time must be after bid start time.");
      return;
    }
    if (!(timing.close < timing.forced)) {
      setError("Forced bid close time must be after the bid close time.");
      return;
    }
    if (timing.close <= Date.now()) {
      setError("Bid close time must be in the future.");
      return;
    }
    if (!Number.isInteger(timing.windowMinutes) || timing.windowMinutes < 1 || timing.windowMinutes > 1440) {
      setError("Trigger window must be a whole number between 1 and 1440 minutes.");
      return;
    }
    if (
      !Number.isInteger(timing.extensionMinutes) ||
      timing.extensionMinutes < 1 ||
      timing.extensionMinutes > 240
    ) {
      setError("Extension duration must be a whole number between 1 and 240 minutes.");
      return;
    }

    setSubmitting(true);
    try {
      const detail = await api.createRfq({
        name: form.name.trim(),
        description: form.description.trim() || undefined,
        currency: form.currency,
        bidStartAt: new Date(form.bidStartAt).toISOString(),
        bidCloseAt: new Date(form.bidCloseAt).toISOString(),
        forcedCloseAt: new Date(form.forcedCloseAt).toISOString(),
        pickupDate: form.pickupDate || undefined,
        triggerWindowMinutes: timing.windowMinutes,
        extensionMinutes: timing.extensionMinutes,
        triggers: form.triggers
      });
      navigate(`/rfqs/${detail.rfq.id}`);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not create the RFQ");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="create-page">
      <div className="detail-breadcrumb">
        <Link to="/" className="back-link">
          ← All auctions
        </Link>
      </div>

      <header className="page-heading">
        <span className="eyebrow">New RFQ</span>
        <h1>Create a British auction</h1>
        <p>
          Set the bidding window, then decide how late activity should extend the close. The forced
          close time is your hard stop.
        </p>
      </header>

      <form className="create-layout" onSubmit={handleSubmit}>
        <div className="create-form">
          <section className="card form-section">
            <div className="section-heading compact">
              <div>
                <span className="section-step">01</span>
                <h2>RFQ details</h2>
              </div>
            </div>
            <div className="field">
              <label htmlFor="name">
                RFQ name <span className="req">*</span>
              </label>
              <input
                id="name"
                value={form.name}
                onChange={(event) => update("name", event.target.value)}
                placeholder="e.g. Ocean Freight — Shanghai to Rotterdam"
                maxLength={120}
                required
              />
              <span className="field-hint">A reference ID is generated automatically.</span>
            </div>
            <div className="field">
              <label htmlFor="description">Description</label>
              <textarea
                id="description"
                rows={3}
                value={form.description}
                onChange={(event) => update("description", event.target.value)}
                placeholder="Scope, volume, incoterms, service expectations…"
                maxLength={1000}
              />
            </div>
            <div className="field-group">
              <div className="field">
                <label htmlFor="currency">Currency</label>
                <select
                  id="currency"
                  value={form.currency}
                  onChange={(event) => update("currency", event.target.value)}
                >
                  {CURRENCIES.map((currency) => (
                    <option key={currency} value={currency}>
                      {currency}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="pickup">Pickup / service date</label>
                <input
                  id="pickup"
                  type="date"
                  value={form.pickupDate}
                  onChange={(event) => update("pickupDate", event.target.value)}
                />
              </div>
            </div>
          </section>

          <section className="card form-section">
            <div className="section-heading compact">
              <div>
                <span className="section-step">02</span>
                <h2>Bidding schedule</h2>
              </div>
            </div>

            <div className="field-group three">
              <div className="field">
                <label htmlFor="bidStart">
                  Bid start <span className="req">*</span>
                </label>
                <input
                  id="bidStart"
                  type="datetime-local"
                  value={form.bidStartAt}
                  onChange={(event) => update("bidStartAt", event.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="bidClose">
                  Bid close <span className="req">*</span>
                </label>
                <input
                  id="bidClose"
                  type="datetime-local"
                  value={form.bidCloseAt}
                  onChange={(event) => update("bidCloseAt", event.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="forcedClose">
                  Forced bid close <span className="req">*</span>
                </label>
                <input
                  id="forcedClose"
                  type="datetime-local"
                  value={form.forcedCloseAt}
                  onChange={(event) => update("forcedCloseAt", event.target.value)}
                  required
                />
              </div>
            </div>

            {warnings.length > 0 && (
              <div className="notice notice-warning compact-notice">
                {warnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
              </div>
            )}
          </section>

          <section className="card form-section">
            <div className="section-heading compact">
              <div>
                <span className="section-step">03</span>
                <h2>British auction rules</h2>
              </div>
            </div>

            <div className="field-group">
              <div className="field">
                <label htmlFor="triggerWindow">Trigger window · X minutes</label>
                <input
                  id="triggerWindow"
                  type="number"
                  min="1"
                  max="1440"
                  step="1"
                  value={form.triggerWindowMinutes}
                  onChange={(event) => update("triggerWindowMinutes", event.target.value)}
                />
                <span className="field-hint">How close to the close time we monitor bidding.</span>
              </div>
              <div className="field">
                <label htmlFor="extension">Extension duration · Y minutes</label>
                <input
                  id="extension"
                  type="number"
                  min="1"
                  max="240"
                  step="1"
                  value={form.extensionMinutes}
                  onChange={(event) => update("extensionMinutes", event.target.value)}
                />
                <span className="field-hint">Extra time added when a trigger fires.</span>
              </div>
            </div>

            <div className="trigger-section">
              <span className="label">Extension triggers</span>
              <label className={`toggle-card ${form.triggers.bidReceived ? "is-on" : ""}`}>
                <input
                  type="checkbox"
                  checked={form.triggers.bidReceived}
                  onChange={() => toggleTrigger("bidReceived")}
                />
                <span className="toggle-ui" aria-hidden="true" />
                <span className="toggle-copy">
                  <strong>Bid received in last X minutes</strong>
                  <small>Any new supplier bid inside the window extends the close time.</small>
                </span>
              </label>
              <label className={`toggle-card ${form.triggers.anyRankChange ? "is-on" : ""}`}>
                <input
                  type="checkbox"
                  checked={form.triggers.anyRankChange}
                  onChange={() => toggleTrigger("anyRankChange")}
                />
                <span className="toggle-ui" aria-hidden="true" />
                <span className="toggle-copy">
                  <strong>Any supplier rank change</strong>
                  <small>Any position movement on the leaderboard triggers an extension.</small>
                </span>
              </label>
              <label className={`toggle-card ${form.triggers.l1Change ? "is-on" : ""}`}>
                <input
                  type="checkbox"
                  checked={form.triggers.l1Change}
                  onChange={() => toggleTrigger("l1Change")}
                />
                <span className="toggle-ui" aria-hidden="true" />
                <span className="toggle-copy">
                  <strong>Lowest bidder (L1) rank change</strong>
                  <small>Only a new lowest-priced supplier triggers an extension.</small>
                </span>
              </label>
            </div>

            {noneSelected && (
              <div className="notice notice-neutral compact-notice">
                <p>
                  No triggers selected — the auction will simply close at the bid close time (still
                  bounded by the forced close).
                </p>
              </div>
            )}
          </section>

          {error && <div className="form-error">{error}</div>}

          <div className="form-actions">
            <Link to="/" className="btn btn-secondary">
              Cancel
            </Link>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? "Creating auction…" : "Create British auction"}
            </button>
          </div>
        </div>

        <aside className="create-side">
          <section className="card preview-card">
            <span className="eyebrow">Timeline preview</span>
            <h2>How this auction will run</h2>

            <ol className="mini-timeline">
              <li>
                <span className="mini-dot" />
                <div>
                  <span>Bidding opens</span>
                  <strong>
                    {Number.isFinite(timing.start) ? formatDateTimeShort(new Date(timing.start).toISOString()) : "—"}
                  </strong>
                </div>
              </li>
              <li className="is-accent">
                <span className="mini-dot" />
                <div>
                  <span>Trigger window opens</span>
                  <strong>
                    {Number.isFinite(timing.windowOpens)
                      ? formatDateTimeShort(new Date(timing.windowOpens).toISOString())
                      : "—"}
                  </strong>
                  <small>After this point, qualifying activity extends the auction.</small>
                </div>
              </li>
              <li>
                <span className="mini-dot" />
                <div>
                  <span>Bid close</span>
                  <strong>
                    {Number.isFinite(timing.close) ? formatDateTimeShort(new Date(timing.close).toISOString()) : "—"}
                  </strong>
                  <small>Can move later, but never past the forced close.</small>
                </div>
              </li>
              <li className="is-stop">
                <span className="mini-dot" />
                <div>
                  <span>Forced close · hard stop</span>
                  <strong>
                    {Number.isFinite(timing.forced) ? formatDateTimeShort(new Date(timing.forced).toISOString()) : "—"}
                  </strong>
                  <small>Bidding stops no matter what.</small>
                </div>
              </li>
            </ol>

            <div className="preview-example">
              <strong>Example</strong>
              <p>
                Bid close is{" "}
                {Number.isFinite(timing.close) ? formatDateTimeShort(new Date(timing.close).toISOString()) : "—"}
                , X = {form.triggerWindowMinutes || 10} min, Y = {form.extensionMinutes || 5} min.
                A qualifying bid inside the last {form.triggerWindowMinutes || 10} minutes adds{" "}
                {form.extensionMinutes || 5} min
                {Number.isFinite(timing.close) && Number.isFinite(timing.extensionMinutes)
                  ? `, moving the close to ${formatDateTimeShort(
                      new Date(timing.close + timing.extensionMinutes * 60_000).toISOString()
                    )}`
                  : ""}
                . If that would cross the forced close, the extension is capped instead.
              </p>
            </div>
          </section>

          <section className="card side-help">
            <h3>What happens on a trigger?</h3>
            <ul className="help-list">
              <li>The bid is saved and ranked instantly.</li>
              <li>
                If inside the trigger window and a selected condition fires, Y minutes are added to
                the close time.
              </li>
              <li>The server caps the new close time at the forced close.</li>
              <li>Every bid and extension is written to the auction activity log.</li>
            </ul>
          </section>
        </aside>
      </form>
    </div>
  );
}
