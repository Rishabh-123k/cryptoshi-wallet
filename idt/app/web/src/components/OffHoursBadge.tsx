import { useNow } from "../hooks.ts";
import { closedDetail, usMarketSession } from "../marketHours.ts";

/** "US market closed · trading 24/7 on-chain", shown only outside NYSE regular hours. Rechecks every minute. */
export function OffHoursBadge({ className = "" }: { className?: string }) {
  const now = useNow(60_000);
  const session = usMarketSession(new Date(now));
  if (session.open) return null;
  return (
    <span
      title={closedDetail(session)}
      className={`inline-flex h-7 shrink-0 items-center gap-2 border border-info/40 bg-info/5 px-2.5 font-mono text-[11px] whitespace-nowrap text-info ${className}`}
    >
      <span className="size-1.5 rounded-full bg-info" aria-hidden />
      <span className="sm:hidden">US closed · 24/7 on-chain</span>
      <span className="hidden sm:inline">US market closed · trading 24/7 on-chain</span>
    </span>
  );
}
