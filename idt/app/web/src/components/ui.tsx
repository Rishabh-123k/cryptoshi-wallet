import { AlertTriangle, LoaderCircle, Star, X } from "lucide-react";
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Link, type LinkProps } from "react-router";
import { isUpstreamDown } from "../api.ts";
import { percent } from "../format.ts";

type Variant = "primary" | "secondary";

const BUTTON_BASE =
  "inline-flex h-12 items-center justify-center gap-2 rounded-lg border px-[22px] font-mono text-[14px] font-medium no-underline transition-colors disabled:cursor-not-allowed disabled:opacity-40";

const BUTTON_VARIANT: Record<Variant, string> = {
  primary: "border-primary bg-primary text-on-primary hover:border-primary-hover hover:bg-primary-hover hover:text-on-primary",
  secondary: "border-text bg-transparent text-text hover:bg-text hover:text-ink",
};

function buttonClass(variant: Variant = "primary", extra = ""): string {
  return `${BUTTON_BASE} ${BUTTON_VARIANT[variant]} ${extra}`;
}

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button type="button" className={buttonClass(variant, className)} {...props} />;
}

export function ButtonLink({ variant = "primary", className = "", ...props }: LinkProps & { variant?: Variant }) {
  return <Link className={buttonClass(variant, className)} {...props} />;
}

export function TextButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="cursor-pointer border-none bg-transparent p-0 font-bold text-cyan underline">
      {children}
    </button>
  );
}

export function DetailRow({ label, value, last = false }: { label: string; value: string; last?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 py-3 text-sm ${last ? "" : "border-b border-line"}`}>
      <span className="text-muted">{label}</span>
      <Mono>{value}</Mono>
    </div>
  );
}

export function Card({ className = "", children }: { className?: string; children: ReactNode }) {
  return <section className={`rounded-[18px] border border-edge bg-panel ${className}`}>{children}</section>;
}

export function Mono({ className = "", children }: { className?: string; children: ReactNode }) {
  return <span className={`font-mono tabular-nums ${className}`}>{children}</span>;
}

export function Label({ children }: { children: ReactNode }) {
  return <span className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">{children}</span>;
}

export function Stat({ label, value, detail }: { label: string; value: ReactNode; detail?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <Label>{label}</Label>
      <Mono className="text-[26px]">{value}</Mono>
      {detail && <Mono className="text-sm text-muted">{detail}</Mono>}
    </div>
  );
}

export function Banner({
  tone = "warning",
  title,
  children,
}: {
  tone?: "warning" | "error";
  title?: string;
  children: ReactNode;
}) {
  const palette =
    tone === "warning"
      ? "border-warn-edge bg-warn-bg text-warn-text"
      : "border-down/40 bg-down/10 text-text";
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`flex items-start gap-3.5 rounded-2xl border px-5 py-4 ${palette}`}>
      <AlertTriangle aria-hidden className={`mt-0.5 size-5 shrink-0 ${tone === "warning" ? "text-amber" : "text-down"}`} />
      <div className="flex flex-col gap-1 text-sm leading-relaxed">
        {title && <span className={`text-[15px] font-bold ${tone === "warning" ? "text-warn-title" : ""}`}>{title}</span>}
        <span>{children}</span>
      </div>
    </div>
  );
}

const TILE_COLORS: Record<string, string> = { USDC: "bg-cyan", SOL: "bg-violet", PENGU: "bg-amber", ETH: "bg-cyan" };
const TILE_FALLBACK = ["bg-accent", "bg-cyan", "bg-violet", "bg-amber", "bg-up"];
const TILE_LABELS: Record<string, string> = { USDC: "USD", PENGU: "PG" };

function tileColor(symbol: string): string {
  const known = TILE_COLORS[symbol];
  if (known) return known;
  const hash = [...symbol].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return TILE_FALLBACK[hash % TILE_FALLBACK.length]!;
}

export function AssetTile({ symbol, icon, size = 40 }: { symbol: string; icon?: string | null; size?: number }) {
  const style = { width: size, height: size, borderRadius: size * 0.28 };
  if (icon) return <img src={icon} alt="" style={style} className="shrink-0 bg-line object-cover" />;
  return (
    <div
      aria-hidden
      style={style}
      className={`flex shrink-0 items-center justify-center text-xs font-bold text-ink ${tileColor(symbol)}`}
    >
      {TILE_LABELS[symbol] ?? symbol.slice(0, 3)}
    </div>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-sm text-muted">
      <LoaderCircle aria-hidden className="size-4 animate-spin" />
      {label}
    </span>
  );
}

export function PriceChange({ ratio, className = "" }: { ratio: number | null; className?: string }) {
  const color = ratio === null || ratio === 0 ? "text-muted" : ratio > 0 ? "text-up" : "text-down";
  return <Mono className={`${color} ${className}`}>{percent(ratio)}</Mono>;
}

export type SettlementState = "signing" | "pending" | "succeeded" | "failed" | "timed_out" | "dry_run";

export function SettlementNotice({
  state,
  success,
  failure,
  explorerUrl,
  onDone,
}: {
  state: SettlementState;
  success: string;
  failure?: string;
  explorerUrl?: string | null;
  onDone: () => void;
}) {
  if (state === "signing") return <Spinner label="Signing and submitting…" />;
  if (state === "pending") return <Spinner label="Submitted. Waiting for the network…" />;

  const outcome = {
    succeeded: { tone: "border-up/40 bg-up/10", message: success },
    failed: { tone: "border-down/40 bg-down/10", message: failure || "It didn't go through. Nothing moved." },
    timed_out: { tone: "border-warn-edge bg-warn-bg", message: "Still pending after a minute. Check Activity for the final status." },
    dry_run: {
      tone: "border-warn-edge bg-warn-bg",
      message: "Simulated (dry run): nothing was signed or sent and no funds moved. It's in your journal, labelled simulated.",
    },
  }[state];
  const { tone, message } = outcome;
  return (
    <div role="status" className={`flex flex-col gap-3 rounded-2xl border px-4 py-3.5 text-sm ${tone}`}>
      <span>{message}</span>
      <div className="flex items-center justify-between">
        {explorerUrl ? (
          <a href={explorerUrl} target="_blank" rel="noreferrer">
            View on explorer
          </a>
        ) : (
          <span />
        )}
        <Button variant="secondary" className="h-9 px-4 text-sm" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

export function TxAmount({ amount, value, className = "" }: { amount: string; value: string | null; className?: string }) {
  return (
    <span className={`flex flex-col items-end gap-0.5 ${className}`}>
      <Mono className="text-sm">{amount}</Mono>
      {value && <Mono className="text-xs text-muted">{value}</Mono>}
    </span>
  );
}

export function TxGlyph({ glyph, color }: { glyph: string; color: string }) {
  return (
    <div className={`flex size-9 shrink-0 items-center justify-center rounded-full border border-edge font-mono ${color}`}>
      {glyph}
    </div>
  );
}

export function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex size-[34px] items-center justify-center border border-text font-mono text-sm font-medium">
        cs
      </div>
      <span className="flex flex-col leading-tight">
        <span className="font-display text-[20px] font-bold tracking-tight">cryptoshi</span>
        <span className="font-mono text-[9px] whitespace-nowrap text-faint">trading wallet</span>
      </span>
    </div>
  );
}

export function GridHorizon({ className = "" }: { className?: string }) {
  const rays = [-152, 114, 380, 646, 912];
  return (
    <svg viewBox="0 0 760 190" preserveAspectRatio="xMidYMax slice" aria-hidden className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}>
      {[
        [105, 0.4],
        [129, 0.3],
        [160, 0.2],
      ].map(([y, opacity]) => (
        <line key={y} x1="0" y1={y} x2="760" y2={y} stroke="#f5f5f5" strokeWidth="1" opacity={opacity} />
      ))}
      {rays.map((x) => (
        <line key={x} x1="380" y1="105" x2={x} y2="190" stroke="#f5f5f5" strokeWidth="1" opacity="0.2" />
      ))}
    </svg>
  );
}

export function Badge({
  tone = "neutral",
  title,
  children,
}: {
  tone?: "neutral" | "up" | "down" | "amber" | "info" | "model";
  title?: string;
  children: ReactNode;
}) {
  const palette = {
    neutral: "border-edge text-muted",
    info: "border-info/40 text-info",
    model: "border-model/40 text-model",
    up: "border-up/40 text-up",
    down: "border-down/40 text-down",
    amber: "border-warn-edge text-amber",
  }[tone];
  return (
    <span title={title} className={`inline-flex h-6 items-center rounded-md border px-2 font-mono text-[11px] whitespace-nowrap ${palette}`}>
      {children}
    </span>
  );
}

export function WatchStar({ watched, onToggle, disabled, symbol }: { watched: boolean; onToggle: () => void; disabled?: boolean; symbol: string }) {
  return (
    <button
      type="button"
      aria-pressed={watched}
      aria-label={watched ? `Remove ${symbol} from watchlist` : `Add ${symbol} to watchlist`}
      disabled={disabled}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
      className="flex cursor-pointer items-center border-none bg-transparent p-1 text-muted hover:text-text disabled:opacity-40"
    >
      <Star aria-hidden className={`size-[18px] ${watched ? "fill-amber text-amber" : ""}`} />
    </button>
  );
}

/**
 * A right-hand side panel over the page; Escape or the backdrop closes it. Below md it fills the screen, or with
 * `sheet` it rises from the bottom instead (QuickTrade).
 */
export function Drawer({ title, onClose, sheet = false, children }: { title: string; onClose: () => void; sheet?: boolean; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className={`fixed inset-0 z-40 flex justify-end ${sheet ? "max-md:items-end" : ""}`}>
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 cursor-default border-none bg-black/60" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative flex w-full flex-col gap-5 overflow-y-auto bg-night p-5 pb-[calc(env(safe-area-inset-bottom)+20px)] md:h-full md:w-[440px] md:border-l md:border-edge md:p-7 ${
          sheet ? "max-h-[92dvh] border-t border-edge md:max-h-none md:border-t-0" : "h-full pt-[calc(env(safe-area-inset-top)+20px)] md:pt-7"
        }`}
      >
        <div className="flex items-center justify-between">
          <h2 className="m-0 text-[19px] font-bold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-m-2.5 flex size-11 cursor-pointer items-center justify-center border-none bg-transparent text-muted hover:text-text md:m-0 md:size-auto">
            <X aria-hidden className="size-5" />
          </button>
        </div>
        {children}
      </aside>
    </div>
  );
}

/**
 * A failed query: what went wrong and a Retry button, never a spinner that waits forever. `offline` replaces the
 * raw message when the upstream is down (502/503), e.g. the engine's storage.
 */
export function ErrorState({
  title,
  error,
  offline,
  onRetry,
  retrying = false,
}: {
  title: string;
  error: Error;
  offline?: string;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  const down = isUpstreamDown(error);
  return (
    <Banner tone="error" title={title}>
      <span className="flex flex-col items-start gap-2.5">
        <span>{down && offline ? offline : error.message}</span>
        {onRetry && (
          <Button variant="secondary" className="h-8 px-3 text-xs" disabled={retrying} onClick={onRetry}>
            {retrying ? "Retrying…" : "Retry"}
          </Button>
        )}
      </span>
    </Banner>
  );
}

export function ProgressBar({ value, color }: { value: number; color?: string | null }) {
  return (
    <div className="h-1.5 w-full bg-line" role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full" style={{ width: `${value * 100}%`, background: color ?? "var(--color-up)" }} />
    </div>
  );
}
