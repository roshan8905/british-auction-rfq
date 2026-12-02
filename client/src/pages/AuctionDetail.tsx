import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { BidForm } from "../components/BidForm";
import { Countdown, useCountdownState } from "../components/Countdown";
import { EventTimeline } from "../components/EventTimeline";
import { StatusBadge } from "../components/StatusBadge";
import { api } from "../lib/api";
import {
  extensionReasonLabel,
  formatDate,
  formatDateTime,
  formatDateTimeShort,
  formatMoney
} from "../lib/format";
import type { BidSubmission, RfqDetail } from "../lib/types";

interface Flash {
  tone: "success" | "warning";
  title: string;
  lines: string[];
}

export function AuctionDetail() {
  const { id } = useParams<{ id: string }>();
  const [detail, setDetail] = useState<RfqDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);

  const refresh = useCallback(async () => {
    if (!id) return;
    try {
      const data = await api.getRfq(id);
      setDetail(data);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load this auction");
    }
  }, [id]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    api
      .getRfq(id)
      .then((data) => {
        if (cancelled) return;
        setDetail(data);
        setError(null);
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setError(loadError instanceof Error ? loadError.message : "Could not load this auction");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    const timer = window.setInterval(() => {
      api
        .getRfq(id)
        .then((data) => {
          if (!cancelled) {
            setDetail(data);
            setError(null);
          }
        })
        .catch(() => {
          /* keep the last good snapshot while polling */
        });
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [id]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 15_000);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const countdown = useCountdownState(
    detail?.rfq.bidCloseAt ?? new Date().toISOString(),
    detail?.rfq.triggerWindowMinutes ?? 1
  );

  function handleBidPlaced(submission: BidSubmission) {
    const ext = submission.extension;
    if (ext.extended) {
      const lines = [
        `New bid close: ${formatDateTime(ext.newCloseAt)}`,
        ...ext.reasons.map(
          (reason) =>
            `${extensionReasonLabel(reason, submission.rfq.triggerWindowMinutes)}` +
            (reason === "L1_CHANGE" ? " — you may be the new L1" : "")
        )
      ];
      if (ext.cappedByForcedClose) {
        lines.push("Extension hit the forced close time and was capped.");
      }
      setFlash({
        tone: "warning",
        title: `Bid accepted · auction extended by ${ext.addedMinutes} min`,
        lines
      });
    } else {
      setFlash({
        tone: "success",
        title: `Bid accepted — ${formatMoney(submission.bid.totalAmount, submission.rfq.currency)}`,
        lines: ["No extension was triggered for this bid."]
      });
    }
    void refresh();
  }

  if (loading) {
    return (
      <div className="detail-page">
        <div className="skeleton-hero" aria-hidden="true" />
        <div className="detail-grid">
          <div className="skeleton-panel" aria-hidden="true" />
          <div className="skeleton-panel" aria-hidden="true" />
        </div>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="empty-state page-empty">
        <div className="empty-icon">◎</div>
        <h2>Auction not found</h2>
        <p>{error ?? "This RFQ may have been removed."}</p>
        <Link to="/" className="btn btn-primary">
          Back to auctions
        </Link>
      </div>
    );
  }

  const { rfq, ranking, bids, events } = detail;
  const isActive = rfq.status === "ACTIVE";
  const anyTrigger = rfq.triggers.bidReceived || rfq.triggers.anyRankChange || rfq.triggers.l1Change;
  const triggerWindowOpen = isActive && countdown.isWindowOpen && anyTrigger;
  const winner = ranking[0];
  const isFinished = rfq.status === "CLOSED" || rfq.status === "FORCE_CLOSED";

  return (
    <div className="detail-page">
      <div className="detail-breadcrumb">
        <Link to="/" className="back-link">
          ← All auctions
        </Link>
        <span className="auto-refresh">
          <span className="live-dot" /> Auto-refreshing
        </span>
      </div>

      <section className="detail-hero">
        <div className="detail-hero-main">
          <div className="detail-topline">
            <StatusBadge status={rfq.status} />
            <span className="ref-no">{rfq.refNo}</span>
            <span className="topline-sep">·</span>
            <span>British auction</span>
          </div>
          <h1>{rfq.name}</h1>
          {rfq.description && <p className="detail-description">{rfq.description}</p>}
          <div className="detail-meta">
            <span>
              Pickup date <strong>{formatDate(rfq.pickupDate)}</strong>
            </span>
            <span>
              Bidding opened <strong>{formatDateTimeShort(rfq.bidStartAt)}</strong>
            </span>
            <span>
              Extension history <strong>{rfq.extensionCount}</strong>
            </span>
          </div>
        </div>

        <div className="detail-price-card">
          <span className="label">Current lowest bid · L1</span>
          {rfq.lowestBid !== null ? (
            <>
              <strong className="detail-price">{formatMoney(rfq.lowestBid, rfq.currency)}</strong>
              <span className="detail-price-sub">{rfq.lowestBidder}</span>
            </>
          ) : (
            <strong className="detail-price price-empty">No bids yet</strong>
          )}
          <div className="detail-price-footer">
            <span>{rfq.bidCount} bids</span>
            <span className="dot-sep">·</span>
            <span>{rfq.supplierCount} suppliers</span>
          </div>
        </div>
      </section>

      <div className="stat-strip">
        <div className="stat-cell">
          <span className="label">{isActive ? "Closes in" : "Bid close"}</span>
          <strong>
            {isActive ? (
              <Countdown target={rfq.bidCloseAt} className="countdown stat-countdown" />
            ) : (
              formatDateTimeShort(rfq.bidCloseAt)
            )}
          </strong>
          <small>{formatDateTime(rfq.bidCloseAt)}</small>
        </div>
        <div className="stat-cell">
          <span className="label">Forced close · hard stop</span>
          <strong>{formatDateTimeShort(rfq.forcedCloseAt)}</strong>
          <small>No bid or extension can cross this time</small>
        </div>
        <div className="stat-cell">
          <span className="label">L1 gap</span>
          <strong>
            {ranking.length > 1
              ? formatMoney(ranking[1].total - ranking[0].total, rfq.currency)
              : ranking.length === 1
                ? "Sole bidder"
                : "—"}
          </strong>
          <small>Distance between L1 and L2</small>
        </div>
      </div>

      {triggerWindowOpen && (
        <div className="notice notice-warning notice-banner">
          <strong>Trigger window is live</strong>
          <p>
            We are inside the last {rfq.triggerWindowMinutes} minutes. A qualifying bid can extend
            this auction by {rfq.extensionMinutes} min, up to the forced close at{" "}
            {formatDateTimeShort(rfq.forcedCloseAt)}.
          </p>
        </div>
      )}

      {isFinished && (
        <div
          className={`notice notice-banner ${
            rfq.status === "FORCE_CLOSED" ? "notice-danger" : "notice-neutral"
          }`}
        >
          <strong>
            {rfq.status === "FORCE_CLOSED"
              ? `Force closed at ${formatDateTime(rfq.forcedCloseAt)}`
              : `Auction closed at ${formatDateTime(rfq.bidCloseAt)}`}
          </strong>
          <p>
            {winner
              ? `Winning bid: ${winner.supplierName} at ${formatMoney(winner.total, rfq.currency)} (L1). Bidding is no longer accepted.`
              : "No bids were received before the close time."}
          </p>
        </div>
      )}

      <div className="detail-grid">
        <div className="detail-main">
          <section className="card">
            <div className="card-head">
              <div>
                <span className="eyebrow">Leaderboard</span>
                <h2>Supplier ranking</h2>
              </div>
              <span className="head-note">Ranked by total price</span>
            </div>

            {ranking.length === 0 ? (
              <div className="inline-empty">
                <p>No bids yet. The first bid will take L1.</p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data-table ranking-table">
                  <thead>
                    <tr>
                      <th>Rank</th>
                      <th>Supplier</th>
                      <th className="num">Best total</th>
                      <th className="num">Transit</th>
                      <th>Validity</th>
                      <th>Submitted</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ranking.map((entry) => {
                      const bestBid = bids.find((bid) => bid.id === entry.bestBidId);
                      return (
                        <tr key={entry.supplierId} className={entry.position === 1 ? "row-l1" : ""}>
                          <td>
                            <span className={`rank rank-${entry.position}`}>{entry.rankLabel}</span>
                          </td>
                          <td>
                            <span className="supplier-name">{entry.supplierName}</span>
                            {entry.position === 1 && <span className="tag tag-winner">Lowest</span>}
                          </td>
                          <td className="num price-cell">{formatMoney(entry.total, rfq.currency)}</td>
                          <td className="num">{bestBid ? `${bestBid.transitDays} day${bestBid.transitDays === 1 ? "" : "s"}` : "—"}</td>
                          <td>{bestBid ? formatDate(bestBid.validityDate) : "—"}</td>
                          <td className="muted-cell">{formatDateTimeShort(entry.submittedAt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <div>
                <span className="eyebrow">Bid book</span>
                <h2>All supplier bids</h2>
              </div>
              <span className="head-note">{bids.length} bids · sorted by price</span>
            </div>

            {bids.length === 0 ? (
              <div className="inline-empty">
                <p>Waiting for the first supplier quote.</p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data-table bids-table">
                  <thead>
                    <tr>
                      <th>Rank</th>
                      <th>Supplier</th>
                      <th className="num">Freight</th>
                      <th className="num">Origin</th>
                      <th className="num">Destination</th>
                      <th className="num">Total</th>
                      <th className="num">Transit</th>
                      <th>Validity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bids.map((bid) => (
                      <tr key={bid.id} className={bid.rankLabel === "L1" ? "row-l1" : ""}>
                        <td>
                          {bid.rankLabel ? (
                            <span className="rank rank-small">{bid.rankLabel}</span>
                          ) : (
                            <span className="muted-cell">—</span>
                          )}
                        </td>
                        <td>
                          <span className="supplier-name">{bid.supplierName}</span>
                          <span className="bid-note">
                            {formatDateTimeShort(bid.createdAt)}
                            {bid.notes ? ` · ${bid.notes}` : ""}
                          </span>
                        </td>
                        <td className="num">{formatMoney(bid.freightCharges, rfq.currency)}</td>
                        <td className="num">{formatMoney(bid.originCharges, rfq.currency)}</td>
                        <td className="num">{formatMoney(bid.destinationCharges, rfq.currency)}</td>
                        <td className="num price-cell">{formatMoney(bid.totalAmount, rfq.currency)}</td>
                        <td className="num">{bid.transitDays}d</td>
                        <td>{formatDate(bid.validityDate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card activity-card">
            <div className="card-head">
              <div>
                <span className="eyebrow">Audit trail</span>
                <h2>Activity log</h2>
              </div>
              <span className="head-note">{events.length} events</span>
            </div>
            <EventTimeline events={events} triggerWindowMinutes={rfq.triggerWindowMinutes} />
          </section>
        </div>

        <aside className="detail-side">
          <BidForm rfq={rfq} onBidPlaced={handleBidPlaced} />

          <section className="card rules-card">
            <div className="card-head">
              <div>
                <span className="eyebrow">Configuration</span>
                <h2>Auction rules</h2>
              </div>
            </div>

            <div className="config-grid">
              <div className="config-box">
                <span>Trigger window (X)</span>
                <strong>{rfq.triggerWindowMinutes} min</strong>
                <small>Monitors the final {rfq.triggerWindowMinutes} min</small>
              </div>
              <div className="config-box">
                <span>Extension (Y)</span>
                <strong>+{rfq.extensionMinutes} min</strong>
                <small>Added once per triggering bid</small>
              </div>
            </div>

            <div className="trigger-list-title">Extension triggers</div>
            <ul className="trigger-list">
              <li className={rfq.triggers.bidReceived ? "is-on" : "is-off"}>
                <span className="check">{rfq.triggers.bidReceived ? "✓" : "×"}</span>
                Bid received in last {rfq.triggerWindowMinutes} min
              </li>
              <li className={rfq.triggers.anyRankChange ? "is-on" : "is-off"}>
                <span className="check">{rfq.triggers.anyRankChange ? "✓" : "×"}</span>
                Any supplier rank change
              </li>
              <li className={rfq.triggers.l1Change ? "is-on" : "is-off"}>
                <span className="check">{rfq.triggers.l1Change ? "✓" : "×"}</span>
                L1 (lowest bidder) change
              </li>
            </ul>

            <div className="rule-note">
              <strong>Forced close protection</strong>
              <p>
                Extensions stop at {formatDateTime(rfq.forcedCloseAt)}. The server caps every
                extension and rejects any bid at or after the close time.
              </p>
            </div>

            <dl className="detail-list">
              <div>
                <dt>Bid start</dt>
                <dd>{formatDateTime(rfq.bidStartAt)}</dd>
              </div>
              <div>
                <dt>Bid close</dt>
                <dd>{formatDateTime(rfq.bidCloseAt)}</dd>
              </div>
              <div>
                <dt>Forced close</dt>
                <dd>{formatDateTime(rfq.forcedCloseAt)}</dd>
              </div>
              <div>
                <dt>Currency</dt>
                <dd>{rfq.currency}</dd>
              </div>
            </dl>
          </section>
        </aside>
      </div>

      {flash && (
        <div className={`toast toast-${flash.tone}`} role="status" aria-live="polite">
          <div className="toast-content">
            <strong>{flash.title}</strong>
            {flash.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
          <button type="button" className="toast-close" onClick={() => setFlash(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}
    </div>
  );
}
