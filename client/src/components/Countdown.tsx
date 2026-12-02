import { useEffect, useState } from "react";

export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);

  return now;
}

function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${pad(minutes)}m`;
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function Countdown({
  target,
  className = "",
  endedLabel = "Ended"
}: {
  target: string;
  className?: string;
  endedLabel?: string;
}) {
  const now = useNow();
  const remaining = Date.parse(target) - now;

  if (Number.isNaN(remaining)) return <span className={className}>—</span>;
  if (remaining <= 0) return <span className={`${className} countdown-ended`}>{endedLabel}</span>;

  return (
    <span className={`${className} ${remaining < 5 * 60_000 ? "countdown-urgent" : ""}`}>
      {formatRemaining(remaining)}
    </span>
  );
}

/** "5m ago", "in 2h" style helper for auction timestamps. */
export function useCountdownState(target: string, windowMinutes: number) {
  const now = useNow();
  const closeAt = Date.parse(target);
  const remaining = closeAt - now;
  const windowStart = closeAt - windowMinutes * 60_000;
  return {
    now,
    remaining,
    isWindowOpen: remaining > 0 && now >= windowStart,
    isUrgent: remaining > 0 && remaining < windowMinutes * 60_000
  };
}
