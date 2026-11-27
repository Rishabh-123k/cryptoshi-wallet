import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { Link } from "react-router";
import {
  useAssets,
  useCreateOfframp,
  useCreateOnramp,
  useExecuteOfframp,
  useMe,
  usePortfolio,
  usePrepareOfframp,
  useRamp,
  tradeErrorTitle,
} from "../api.ts";
import { Page } from "../components/AppShell.tsx";
import { AssetTile, Badge, Banner, Button, Card, DetailRow, Label, Spinner } from "../components/ui.tsx";
import { holdings, isPositiveDecimal, isRampTerminal, rampProviderName, rampStatusLabel, sanitizeDecimal, shortAddress, usd } from "../format.ts";
import { useNow } from "../hooks.ts";
import { useTradeGuard } from "../idt.ts";
import type { CreatedRamp, PreparedOfframp, RampProvider, Wallet } from "../types.ts";

const CHAINS: Record<string, { name: string; symbol: string; note: string }> = {
  solana: { name: "Solana", symbol: "SOL", note: "Send USDC or SOL on Solana to trade Solana tokens." },
  evm: { name: "Base", symbol: "ETH", note: "Send USDC or ETH on Base to trade Base tokens. The same address also holds Ethereum tokens." },
};

const ONRAMP: { id: RampProvider; detail: string }[] = [
  { id: "PAYPAL", detail: "Card, bank or PayPal balance" },
  { id: "APPLE_PAY", detail: "A card in Apple Wallet" },
  { id: "GOOGLE_PAY", detail: "A card in Google Wallet" },
  { id: "COINBASE", detail: "From your Coinbase account" },
];

const OFFRAMP: { id: RampProvider; detail: string }[] = [
  { id: "PAYPAL", detail: "To your PayPal balance" },
  { id: "COINBASE", detail: "To your Coinbase account" },
];

const PRESETS = ["25", "50", "100", "250"];

function errorText(err: Error): { title: string | undefined; message: string } {
  return { title: tradeErrorTitle(err), message: err.message };
}

// Opened synchronously on the click, so a popup blocker lets it through, then pointed at the provider page.
function openProviderTab(): Window | null {
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  return tab;
}

function sendTo(tab: Window | null, url: string) {
  if (tab && !tab.closed) tab.location.href = url;
  else window.open(url, "_blank", "noopener,noreferrer");
}

function ProviderCard({ id, detail, selected, onSelect, disabled }: { id: RampProvider; detail: string; selected: boolean; onSelect: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onSelect}
      className={`flex cursor-pointer flex-col items-start gap-1 border px-4 py-3.5 text-left disabled:cursor-not-allowed disabled:opacity-40 ${
        selected ? "border-text bg-raised" : "border-edge bg-ink hover:border-muted"
      }`}
    >
      <span className="text-[15px] font-bold text-text">{rampProviderName(id)}</span>
      <span className="text-xs text-muted">{detail}</span>
    </button>
  );
}

function AmountField({
  value,
  onChange,
  disabled,
  label,
  presets = PRESETS,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  label: string;
  presets?: string[];
}) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1.5">
        <Label>{label}</Label>
        <span className="flex h-11 items-center gap-1 border border-edge bg-ink px-3 font-mono text-lg">
          <span className="text-muted">$</span>
          <input
            value={value}
            inputMode="decimal"
            placeholder="0"
            disabled={disabled}
            aria-label={label}
            onChange={(e) => onChange(sanitizeDecimal(e.target.value))}
            className="w-[9ch] border-none bg-transparent font-mono text-text outline-none placeholder:text-edge"
          />
        </span>
      </label>
      <div className="flex gap-2">
        {presets.map((p) => (
          <button
            key={p}
            type="button"
            disabled={disabled}
            onClick={() => onChange(p)}
            className={`h-11 cursor-pointer border bg-raised px-3.5 font-mono text-sm text-text hover:bg-hover disabled:opacity-40 ${value === p ? "border-text font-bold" : "border-edge"}`}
          >
            ${p}
          </button>
        ))}
      </div>
    </div>
  );
}

function RampStatus({ rampId, provider, redirectUrl }: { rampId: string; provider: string; redirectUrl: string | null }) {
  const ramp = useRamp(rampId);
  const status = ramp.data?.status;
  const done = isRampTerminal(status);
  const tone = status === "completed" ? "border-up/40 bg-up/10" : status === "failed" || status === "expired" ? "border-down/40 bg-down/10" : "border-edge bg-ink";
  return (
    <div role="status" className={`flex flex-col gap-2 border px-4 py-3.5 text-sm ${tone}`}>
      <span className="flex items-center gap-2">
        {!done && <Spinner label="" />}
        {ramp.data ? rampStatusLabel(ramp.data) : `Opened ${provider} in a new tab.`}
      </span>
      {ramp.data?.failure_reason && <span className="text-xs text-muted">{ramp.data.failure_reason}</span>}
      <span className="flex gap-4 text-xs">
        {redirectUrl && !done && (
          <a href={redirectUrl} target="_blank" rel="noreferrer noopener">
            Reopen {provider} ↗
          </a>
        )}
        <Link to="/activity" className="text-muted">
          See it in Activity
        </Link>
      </span>
    </div>
  );
}

function AddMoney({ solana }: { solana: Wallet | undefined }) {
  const [provider, setProvider] = useState<RampProvider>("PAYPAL");
  const [amount, setAmount] = useState("50");
  const create = useCreateOnramp();
  const [started, setStarted] = useState<CreatedRamp | null>(null);
  const valid = isPositiveDecimal(amount) && /^\d+(\.\d{1,2})?$/.test(amount) && Number(amount) <= 100_000;
  const name = rampProviderName(provider);

  function start() {
    const tab = openProviderTab();
    create.mutate(
      { provider, amount_usd: amount, chain: "solana" },
      {
        onSuccess: (r) => {
          setStarted(r);
          if (r.redirect_url) sendTo(tab, r.redirect_url);
          else tab?.close();
        },
        onError: () => tab?.close(),
      },
    );
  }

  return (
    <Card className="flex flex-col gap-5 p-4 md:p-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="m-0 text-[19px] font-bold">Add money</h2>
        <span className="text-xs text-muted">Through True Markets ramps · arrives as USDC</span>
      </div>
      <div className="flex flex-col gap-2">
        <Label>Pay with</Label>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {ONRAMP.map((p) => (
            <ProviderCard key={p.id} id={p.id} detail={p.detail} selected={provider === p.id} disabled={create.isPending} onSelect={() => setProvider(p.id)} />
          ))}
        </div>
        <span className="text-xs text-faint">Venmo and Zelle aren't supported by True Markets yet. PayPal covers card and bank.</span>
      </div>
      <AmountField label="Amount (USD)" value={amount} onChange={setAmount} disabled={create.isPending} />
      <div className="border border-edge bg-raised px-4 py-0.5">
        <DetailRow label="Arrives as" value="USDC" />
        <DetailRow label="Target network" value={solana ? `Solana · ${shortAddress(solana.address)}` : "Solana"} last />
      </div>
      <span className="-mt-3 text-xs text-faint">
        True Markets routes the provider and settles the ramp; it reports the network it used on the ramp in Activity. Provider fees and limits show on the
        provider page.
      </span>
      {create.error && (
        <Banner tone="error" title={errorText(create.error).title}>
          {errorText(create.error).message}
        </Banner>
      )}
      <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:gap-4">
        <Button className="h-11 shrink-0 px-5 text-sm" disabled={!valid || create.isPending} onClick={start}>
          {create.isPending ? "Opening…" : `Continue to ${name} ↗`}
        </Button>
        <span className="text-xs text-muted">Opens {name} in a new tab. You pay there; cryptoshi never sees your card or bank.</span>
      </div>
      {started && <RampStatus key={started.ramp_id} rampId={started.ramp_id} provider={started.provider_name} redirectUrl={started.redirect_url} />}
    </Card>
  );
}

type CashOutStep = { kind: "idle" } | { kind: "started"; ramp: CreatedRamp } | { kind: "review"; ramp: CreatedRamp; prepared: PreparedOfframp } | { kind: "sent"; ramp: CreatedRamp; status: string; explorerUrl?: string | null };

function CashOut() {
  const guard = useTradeGuard();
  const portfolio = usePortfolio();
  const assets = useAssets();
  const [provider, setProvider] = useState<RampProvider>("PAYPAL");
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState<CashOutStep>({ kind: "idle" });
  const create = useCreateOfframp();
  const prepare = usePrepareOfframp();
  const execute = useExecuteOfframp();
  const now = useNow(1000);

  const dryRun = guard.data?.dry_run ?? true;
  const cap = guard.data?.max_order_usd;
  const usdc = holdings(portfolio.data, assets.data)
    .filter((h) => h.cash)
    .reduce((sum, h) => sum + Number(h.available), 0);
  const valid = isPositiveDecimal(amount) && /^\d+(\.\d{1,2})?$/.test(amount);
  const cashOutPresets = ["5", "10", "25", "50"].filter((p) => cap === undefined || Number(p) <= cap);
  const overCap = cap !== undefined && Number(amount) > cap;
  const name = rampProviderName(provider);
  const busy = create.isPending || prepare.isPending || execute.isPending;
  const error = execute.error ?? prepare.error ?? create.error;

  function start() {
    const tab = dryRun ? null : openProviderTab();
    create.mutate(
      { provider, amount_usd: amount },
      {
        onSuccess: (ramp) => {
          if (ramp.redirect_url) sendTo(tab, ramp.redirect_url);
          else tab?.close();
          setStep({ kind: "started", ramp });
          // Simulated: there's no provider page to finish, so go straight to the review.
          if (ramp.status === "simulated") review(ramp);
        },
        onError: () => tab?.close(),
      },
    );
  }

  function review(ramp: CreatedRamp) {
    execute.reset();
    prepare.mutate(ramp.ramp_id, { onSuccess: (prepared) => setStep({ kind: "review", ramp, prepared }) });
  }

  function confirm(ramp: CreatedRamp, prepared: PreparedOfframp) {
    execute.mutate(
      { rampId: ramp.ramp_id, token: prepared.confirm.token },
      { onSuccess: (res) => setStep({ kind: "sent", ramp, status: res.status, explorerUrl: res.explorer_url }) },
    );
  }

  function reset() {
    create.reset();
    prepare.reset();
    execute.reset();
    setStep({ kind: "idle" });
  }

  const secondsLeft = step.kind === "review" ? Math.max(0, Math.ceil((Date.parse(step.prepared.confirm.expires_at) - now) / 1000)) : 0;

  return (
    <Card className="flex flex-col gap-5 p-4 md:p-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="m-0 flex flex-wrap items-center gap-3 text-[19px] font-bold">
          Cash out
          {guard.data && (dryRun ? <Badge tone="amber">DRY_RUN · simulated</Badge> : <Badge tone="down">LIVE</Badge>)}
        </h2>
        <span className="text-xs text-muted">Sell USDC for dollars through True Markets</span>
      </div>
      <div className="flex flex-col gap-2">
        <Label>Pay out to</Label>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {OFFRAMP.map((p) => (
            <ProviderCard key={p.id} id={p.id} detail={p.detail} selected={provider === p.id} disabled={step.kind !== "idle" || busy} onSelect={() => setProvider(p.id)} />
          ))}
        </div>
      </div>
      <AmountField label="Amount (USDC)" value={amount} onChange={setAmount} disabled={step.kind !== "idle" || busy} presets={cashOutPresets} />
      <span className="-mt-3 text-xs text-muted">
        {usd(usdc)} USDC in the wallet{cap !== undefined ? ` · up to ${usd(cap)} per cash-out (safety cap)` : ""}
      </span>
      {overCap && <span className="-mt-3 text-xs text-amber">Over the {usd(cap!)} per-cash-out cap.</span>}
      {error && (
        <Banner tone="error" title={errorText(error).title}>
          {errorText(error).message}
        </Banner>
      )}

      {step.kind === "idle" && (
        <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:gap-4">
          <Button className="h-11 shrink-0 px-5 text-sm" disabled={!valid || overCap || busy} onClick={start}>
            {create.isPending ? "Starting…" : dryRun ? `Start cash-out to ${name} (simulated)` : `Start cash-out with ${name} ↗`}
          </Button>
          <span className="text-xs text-muted">
            {dryRun ? "DRY_RUN is on: the whole flow runs, but nothing is created, signed or sent." : `Opens ${name} to link your account, then you confirm the transfer here.`}
          </span>
        </div>
      )}

      {step.kind === "started" && step.ramp.status !== "simulated" && (
        <div className="flex flex-col gap-3 border border-edge bg-ink px-4 py-3.5 text-sm">
          <span>
            Finish on {step.ramp.provider_name} in the other tab, then come back to review the USDC transfer.{" "}
            {step.ramp.redirect_url && (
              <a href={step.ramp.redirect_url} target="_blank" rel="noreferrer noopener">
                Reopen {step.ramp.provider_name} ↗
              </a>
            )}
          </span>
          <span className="flex gap-3">
            <Button className="h-10 px-4 text-sm" disabled={busy} onClick={() => review(step.ramp)}>
              {prepare.isPending ? "Preparing…" : `I've finished on ${step.ramp.provider_name}: review transfer`}
            </Button>
            <Button variant="secondary" className="h-10 px-4 text-sm" onClick={reset}>
              Cancel
            </Button>
          </span>
        </div>
      )}

      {step.kind === "review" && (
        <div className="flex flex-col gap-3">
          {step.prepared.simulated && <Banner title="Simulated cash-out (dry run)">No cash-out exists at True Markets. Confirming signs and sends nothing.</Banner>}
          <div className="border border-edge bg-raised px-4 py-0.5">
            <DetailRow label="You send" value={`${step.prepared.amount_usd} USDC`} />
            <DetailRow label="Paid out to" value={step.ramp.provider_name} />
            <DetailRow label="Confirmation" value={secondsLeft > 0 ? `valid ${secondsLeft}s` : "expired"} last />
          </div>
          <span className="flex flex-wrap gap-3">
            {secondsLeft > 0 ? (
              <Button className="h-11 px-5 text-sm" disabled={busy} onClick={() => confirm(step.ramp, step.prepared)}>
                {execute.isPending ? "Signing and sending…" : `Confirm cash-out ${usd(step.prepared.amount_usd)}${step.prepared.simulated ? " (simulated)" : ""}`}
              </Button>
            ) : (
              <Button className="h-11 px-5 text-sm" disabled={busy} onClick={() => review(step.ramp)}>
                Review again
              </Button>
            )}
            <Button variant="secondary" className="h-11 px-5 text-sm" onClick={reset}>
              Cancel
            </Button>
          </span>
        </div>
      )}

      {step.kind === "sent" &&
        (step.status === "dry_run" ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 border border-warn-edge bg-warn-bg px-4 py-3.5 text-sm">
            <span>Simulated (dry run): nothing was created, signed or sent, and no funds moved.</span>
            <Button variant="secondary" className="h-9 px-4 text-sm" onClick={reset}>
              Done
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <RampStatus rampId={step.ramp.ramp_id} provider={step.ramp.provider_name} redirectUrl={null} />
            {step.explorerUrl && (
              <a href={step.explorerUrl} target="_blank" rel="noreferrer" className="text-sm">
                View the USDC transfer on the explorer
              </a>
            )}
          </div>
        ))}
    </Card>
  );
}

function WalletCard({ wallet }: { wallet: Wallet }) {
  const [copied, setCopied] = useState(false);
  const chain = CHAINS[wallet.chain_family] ?? { name: wallet.chain_family, symbol: wallet.chain_family, note: "" };

  async function copy() {
    await navigator.clipboard.writeText(wallet.address);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Card className="flex flex-col items-center gap-5 p-4 sm:flex-row sm:gap-7 md:p-7">
      <div className="shrink-0 rounded-2xl bg-text p-3">
        <QRCodeSVG value={wallet.address} size={132} bgColor="#F4F0FF" fgColor="#0D0A17" title={`${chain.name} address QR code`} />
      </div>
      <div className="flex w-full min-w-0 flex-col gap-3.5">
        <div className="flex items-center gap-2.5">
          <AssetTile symbol={chain.symbol} size={32} />
          <h3 className="m-0 font-display text-[18px] font-bold">{chain.name}</h3>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>Your address</Label>
          <span className="font-mono text-sm leading-normal break-all">{wallet.address}</span>
        </div>
        {chain.note && <p className="m-0 text-sm leading-snug text-muted">{chain.note}</p>}
        <div>
          <Button className="h-11 rounded-xl px-5 text-sm" onClick={copy}>
            {copied ? "Copied" : "Copy address"}
          </Button>
        </div>
      </div>
    </Card>
  );
}

export function AddFunds() {
  const me = useMe();
  const solana = me.data?.wallets.find((w) => w.chain_family === "solana");

  return (
    <Page title="Add funds" subtitle="Top up with PayPal, Apple Pay, Google Pay or Coinbase, cash out, or send crypto from another wallet.">
      {me.isPending && <Spinner />}
      {me.data && me.data.wallets.length === 0 && (
        <Banner title="Your wallet is still being set up">Sign in again to finish creating your addresses.</Banner>
      )}
      {me.data?.ready && (
        <>
          <AddMoney solana={solana} />
          <CashOut />
        </>
      )}
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-[19px] font-bold">Send crypto from another wallet</h2>
        <p className="m-0 text-sm text-muted">Send from any wallet or exchange to your cryptoshi address.</p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2 lg:gap-5">
        {me.data?.wallets.map((wallet) => <WalletCard key={wallet.address} wallet={wallet} />)}
      </div>
      <Banner title="Match the network to the address">
        Tokens sent on the wrong network can be lost for good. This app uses real funds; there is no test mode.
      </Banner>
      <p className="m-0 text-sm text-muted">Deposits appear in your balance once the network confirms them, usually within a minute on Solana.</p>
    </Page>
  );
}
