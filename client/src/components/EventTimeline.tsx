import { extensionReasonLabel, formatDateTime, formatRelative } from "../lib/format";
import type { AuctionEvent } from "../lib/types";

const EVENT_STYLES: Record<string, { label: string; symbol: string; className: string }> = {
  RFQ_CREATED: { label: "Created", symbol: "✦", className: "event-created" },
  AUCTION_STARTED: { label: "Opened", symbol: "▶", className: "event-started" },
  BID_SUBMITTED: { label: "Bid", symbol: "↓", className: "event-bid" },
  AUCTION_EXTENDED: { label: "Extended", symbol: "+", className: "event-extended" },
  AUCTION_CLOSED: { label: "Closed", symbol: "■", className: "event-closed" },
  AUCTION_FORCE_CLOSED: { label: "Force closed", symbol: "!", className: "event-forced" }
};

export function EventTimeline({
  events,
  triggerWindowMinutes
}: {
  events: AuctionEvent[];
  triggerWindowMinutes: number;
}) {
  return (
    <ol className="timeline">
      {events.map((event) => {
        const style = EVENT_STYLES[event.type] ?? {
          label: event.type,
          symbol: "•",
          className: "event-created"
        };
        const reasons = Array.isArray(event.metadata.reasons)
          ? (event.metadata.reasons as string[])
          : [];
        const addedMinutes =
          typeof event.metadata.addedMinutes === "number" ? event.metadata.addedMinutes : null;

        return (
          <li key={event.id} className={`timeline-item ${style.className}`}>
            <span className="timeline-marker" aria-hidden="true">
              {style.symbol}
            </span>
            <div className="timeline-body">
              <div className="timeline-meta">
                <span className="timeline-label">{style.label}</span>
                <time dateTime={event.createdAt}>{formatDateTime(event.createdAt)}</time>
                <span className="timeline-relative">{formatRelative(event.createdAt)}</span>
              </div>
              <p>{event.message}</p>
              {reasons.length > 0 && (
                <div className="timeline-chips">
                  {addedMinutes !== null && <span className="chip chip-amber">+{addedMinutes} min</span>}
                  {reasons.map((reason) => (
                    <span key={reason} className="chip chip-ghost">
                      {extensionReasonLabel(reason, triggerWindowMinutes)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
