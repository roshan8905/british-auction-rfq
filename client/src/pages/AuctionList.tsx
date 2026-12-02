import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { StatusBadge } from "../components/StatusBadge";
import { Countdown } from "../components/Countdown";
import { api } from "../lib/api";
import { formatDateTimeShort, formatMoney } from "../lib/format";
import type { Rfq, RfqStatus } from "../lib/types";

type Filter = "ALL" | RfqStatus;

const FILTERS: { value: Filter; label: string }[] = [
  { value: "ALL", label: "All" },
  { value: "ACTIVE", label: "Active" },
  { value: "SCHEDULED", label: "Scheduled" },
  { value: "CLOSED", label: "Closed" },
  { value: "FORCE_CLOSED", label: "Force closed" }
];

function triggerSummary(rfq: Rfq): string {
  const labels: string[] = [];
  if (rfq.triggers.bidReceived) labels.push("Bid");
  if (rfq.triggers.anyRankChange) labels.push("Rank");
  if (rfq.triggers.l1Change) labels.push("L1");
  return labels.length > 0 ? labels.join(" · ") : "Fixed close";
}

export function AuctionList() {
  const [rfqs, setRfqs] = useState<Rfq[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("ALL");
  const [search, setSearch] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function load(initial: boolean) {
      try {
        const data = await api.listRfqs();
        if (cancelled) return;
        setRfqs(data);
        setError(null);
      } catch (loadError) {
        if (cancelled) return;
        if (initial) {
          setError(loadError instanceof Error ? loadError.message : "Could not load auctions");
        }
      } finally {
        if (!cancelled && initial) setLoading(false);
      }
    }

    load(true);
    const timer = window.setInterval(() => load(false), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const counts = useMemo(() => {
    const result: Record<Filter, number> = {
      ALL: rfqs.length,
      ACTIVE: 0,
      SCHEDULED: 0,
      CLOSED: 0,
      FORCE_CLOSED: 0
    };
    for (const rfq of rfqs) result[rfq.status] += 1;
    return result;
  }, [rfqs]);

  const stats = useMemo(
    () => ({
      live: counts.ACTIVE,
      bids: rfqs.reduce((sum, rfq) => sum + rfq.bidCount, 0),
      extensions: rfqs.reduce((sum, rfq) => sum + rfq.extensionCount, 0),
      closed: counts.CLOSED + counts.FORCE_CLOSED
    }),
    [rfqs, counts]
  );

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return rfqs.filter((rfq) => {
      if (filter !== "ALL" && rfq.status !== filter) return false;
      if (!query) return true;
      return (
        rfq.name.toLowerCase().includes(query) ||
        rfq.refNo.toLowerCase().includes(query) ||
        (rfq.lowestBidder ?? "").toLowerCase().includes(query)
      );
    });
  }, [rfqs, filter, search]);

  return (
    <div className="list-page">
      <section className="hero">
        <div className="hero-copy">
          <span className="hero-eyebrow">British auction · Live RFQs</span>
          <h1>Competitive bids. Fair close.</h1>
          <p>
            Suppliers lower their prices in the open while the clock guards the finish line.
            Late bidding triggers a short extension — never beyond the forced close time.
          </p>
          <div className="hero-actions">
            <Link to="/rfqs/new" className="btn btn-light">
              Create a British auction
            </Link>
            <a href="#auctions" className="hero-link">
              Browse live auctions
            </a>
          </div>
        </div>
        <div className="hero-stats">
          <div className="hero-stat">
            <span>Live now</span>
            <strong>{stats.live}</strong>
          </div>
          <div className="hero-stat">
            <span>Bids placed</span>
            <strong>{stats.bids}</strong>
          </div>
          <div className="hero-stat">
            <span>Time extensions</span>
            <strong>{stats.extensions}</strong>
          </div>
          <div className="hero-stat">
            <span>Closed</span>
            <strong>{stats.closed}</strong>
          </div>
        </div>
      </section>

      <section id="auctions" className="list-section">
        <div className="section-heading">
          <div>
            <span className="eyebrow">Auction board</span>
            <h2>All British auctions</h2>
          </div>
          <div className="search-box">
            <span aria-hidden="true">⌕</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search RFQ, ref or supplier"
              aria-label="Search auctions"
            />
          </div>
        </div>

        <div className="filter-row">
          {FILTERS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`filter-chip ${filter === option.value ? "is-active" : ""}`}
              onClick={() => setFilter(option.value)}
            >
              {option.label}
              <span>{counts[option.value]}</span>
            </button>
          ))}
        </div>

        {error && (
          <div className="notice notice-danger">
            <strong>Could not reach the auction board</strong>
            <p>{error}</p>
          </div>
        )}

        {loading ? (
          <div className="auction-grid">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="auction-card skeleton-card" aria-hidden="true">
                <div className="skeleton-line short" />
                <div className="skeleton-line title" />
                <div className="skeleton-line" />
                <div className="skeleton-line price" />
              </div>
            ))}
          </div>
        ) : visible.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">◎</div>
            <h3>No auctions match this view</h3>
            <p>Try another status filter or clear the search.</p>
            {(filter !== "ALL" || search) && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setFilter("ALL");
                  setSearch("");
                }}
              >
                Reset filters
              </button>
            )}
          </div>
        ) : (
          <div className="auction-grid">
            {visible.map((rfq) => (
              <Link key={rfq.id} to={`/rfqs/${rfq.id}`} className="auction-card">
                <div className="auction-card-top">
                  <span className="ref-no">{rfq.refNo}</span>
                  <StatusBadge status={rfq.status} />
                </div>

                <div className="auction-card-title">
                  <h3>{rfq.name}</h3>
                  {rfq.description && <p>{rfq.description}</p>}
                </div>

                <div className="auction-card-price">
                  <div className="price-block">
                    <span className="label">Current L1</span>
                    {rfq.lowestBid !== null ? (
                      <>
                        <strong>{formatMoney(rfq.lowestBid, rfq.currency)}</strong>
                        <span className="price-sub">{rfq.lowestBidder}</span>
                      </>
                    ) : (
                      <strong className="price-empty">No bids yet</strong>
                    )}
                  </div>
                  <div className="mini-stats">
                    <span>
                      <b>{rfq.bidCount}</b> bids
                    </span>
                    <span>
                      <b>{rfq.supplierCount}</b> suppliers
                    </span>
                    {rfq.extensionCount > 0 && (
                      <span className="ext-count">
                        +{rfq.extensionCount} extension{rfq.extensionCount === 1 ? "" : "s"}
                      </span>
                    )}
                  </div>
                </div>

                <div className="auction-card-footer">
                  <div>
                    <span className="label">
                      {rfq.status === "ACTIVE"
                        ? "Closes in"
                        : rfq.status === "SCHEDULED"
                          ? "Opens in"
                          : "Bid close"}
                    </span>
                    <span className="footer-value">
                      {rfq.status === "ACTIVE" ? (
                        <Countdown target={rfq.bidCloseAt} className="countdown" />
                      ) : rfq.status === "SCHEDULED" ? (
                        <Countdown target={rfq.bidStartAt} className="countdown" />
                      ) : (
                        formatDateTimeShort(rfq.bidCloseAt)
                      )}
                    </span>
                    <span className="footer-sub">
                      {rfq.status === "CLOSED" || rfq.status === "FORCE_CLOSED"
                        ? "Bidding ended"
                        : `Closes ${formatDateTimeShort(rfq.bidCloseAt)}`}
                    </span>
                  </div>
                  <div>
                    <span className="label">Forced close</span>
                    <span className="footer-value">{formatDateTimeShort(rfq.forcedCloseAt)}</span>
                  </div>
                </div>

                <div className="auction-card-rules">
                  <span className="chip">Window {rfq.triggerWindowMinutes}m</span>
                  <span className="chip">+{rfq.extensionMinutes}m</span>
                  <span className="chip chip-ghost">{triggerSummary(rfq)}</span>
                  <span className="card-arrow" aria-hidden="true">
                    →
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
