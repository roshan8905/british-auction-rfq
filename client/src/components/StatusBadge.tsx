import { statusLabel } from "../lib/format";
import type { RfqStatus } from "../lib/types";

export function StatusBadge({ status }: { status: RfqStatus }) {
  const className = `status status-${status.toLowerCase().replace(/_/g, "-")}`;
  return (
    <span className={className}>
      <span className="status-dot" aria-hidden="true" />
      {statusLabel(status)}
    </span>
  );
}
