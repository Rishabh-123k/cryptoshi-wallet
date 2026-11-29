import { useState, type FormEvent } from "react";
import { ApiError, useChangePassword, useMe } from "../api.ts";
import { Page } from "../components/AppShell.tsx";
import { Badge, Banner, Button, Card, DetailRow, Label, Spinner } from "../components/ui.tsx";
import { chainName, passwordProblem, shortAddress, usd } from "../format.ts";
import { useTradeGuard } from "../idt.ts";
import { readTheme, setTheme, THEMES, type ThemeId, type ThemeOption } from "../theme.ts";

const INPUT = "h-11 rounded-xl border border-edge bg-ink px-3.5 text-base text-text md:text-sm outline-none focus:border-muted";

function PasswordCard() {
  const change = useChangePassword();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [touched, setTouched] = useState(false);
  const problem = passwordProblem(current, next, again);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setTouched(true);
    if (problem) return;
    change.mutate(
      { current_password: current, new_password: next },
      {
        onSuccess: () => {
          setCurrent("");
          setNext("");
          setAgain("");
          setTouched(false);
        },
      },
    );
  }

  const wrong = change.error instanceof ApiError && change.error.code === "wrong_password";
  return (
    <Card className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-[17px] font-bold">Change password</h2>
        <span className="text-[13px] text-muted">Changing it signs out every other session. This browser stays signed in.</span>
      </div>
      <form onSubmit={onSubmit} className="m-0 flex flex-col gap-3">
        <label className="flex flex-col gap-1.5 text-[13px] text-muted">
          Current password
          <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={INPUT} />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px] text-muted">
          New password
          <input type="password" autoComplete="new-password" minLength={8} value={next} onChange={(e) => setNext(e.target.value)} className={INPUT} />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px] text-muted">
          New password again
          <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className={INPUT} />
        </label>
        {touched && problem && <p role="alert" className="m-0 text-sm text-down">{problem}</p>}
        {change.error && <p role="alert" className="m-0 text-sm text-down">{wrong ? "That isn't your current password." : change.error.message}</p>}
        {change.isSuccess && <p role="status" className="m-0 text-sm text-up">Password changed. Other sessions were signed out.</p>}
        <Button type="submit" disabled={change.isPending} className="self-start">
          {change.isPending ? "Saving…" : "Change password"}
        </Button>
      </form>
    </Card>
  );
}

// A miniature of the theme: page, a card, a line of text and the accent, in that theme's own colours.
function ThemeSwatch({ swatch }: { swatch: ThemeOption["swatch"] }) {
  return (
    <span aria-hidden className="flex h-12 w-16 shrink-0 items-end rounded-md border border-edge p-1.5" style={{ background: swatch.bg }}>
      <span className="flex w-full flex-col gap-1 rounded-sm p-1.5" style={{ background: swatch.surface }}>
        <span className="block h-1 w-3/4 rounded-full" style={{ background: swatch.text }} />
        <span className="block h-1.5 w-1/2 rounded-full" style={{ background: swatch.accent }} />
      </span>
    </span>
  );
}

function AppearanceCard() {
  const [theme, choose] = useState<ThemeId>(() => readTheme());
  function pick(id: ThemeId) {
    setTheme(id);
    choose(id);
  }
  return (
    <Card className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <h2 id="appearance-heading" className="m-0 text-[17px] font-bold">Appearance</h2>
        <span className="text-[13px] text-muted">Saved in this browser only.</span>
      </div>
      <div role="radiogroup" aria-labelledby="appearance-heading" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {THEMES.map((t) => {
          const active = t.id === theme;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => pick(t.id)}
              className={`flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border bg-raised p-3 text-left text-text hover:bg-hover ${active ? "border-accent" : "border-edge"}`}
            >
              <ThemeSwatch swatch={t.swatch} />
              <span className="flex flex-col gap-0.5">
                <span className="text-sm font-semibold">{t.label}</span>
                <span className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">{active ? "In use" : "Select"}</span>
              </span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

function GuardCard() {
  const guard = useTradeGuard();
  const g = guard.data;
  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-[17px] font-bold">Trade guard</h2>
        {g && (g.dry_run ? <Badge tone="amber">DRY_RUN on</Badge> : <Badge tone="down">LIVE</Badge>)}
      </div>
      {guard.isPending && <Spinner />}
      {guard.error && <Banner tone="error">{guard.error.message}</Banner>}
      {g && (
        <>
          <div className="rounded-[14px] border border-edge bg-ink px-4 py-0.5">
            <DetailRow label="Mode" value={g.dry_run ? "Dry run: journaled, never signed or sent" : "Live on mainnet"} />
            <DetailRow label="Per-order cap" value={usd(g.max_order_usd)} />
            <DetailRow label="Total live cap" value={usd(g.max_total_usd)} />
            <DetailRow label="Confirmation window" value="60 seconds" last />
          </div>
          <span className="text-xs text-faint">
            The guard is set on the server (DRY_RUN, MAX_ORDER_USD, MAX_TOTAL_USD) and can't be changed from the app.
          </span>
        </>
      )}
    </Card>
  );
}

export function Settings() {
  const me = useMe();
  return (
    <Page title="Settings" subtitle="Your account, password, appearance and the trading safety rails.">
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <div className="flex flex-col gap-4 lg:gap-5">
          <PasswordCard />
          <AppearanceCard />
        </div>
        <div className="flex flex-col gap-5">
          <GuardCard />
          <Card className="flex flex-col gap-3 p-6">
            <h2 className="m-0 text-[17px] font-bold">Account</h2>
            <div className="rounded-[14px] border border-edge bg-ink px-4 py-0.5">
              <DetailRow label="Email" value={me.data?.email ?? "—"} last={!me.data?.wallets.length} />
              {me.data?.wallets.map((w, i) => (
                <DetailRow key={w.address} label={`${chainName(w.chain_family) || w.chain_family} wallet`} value={shortAddress(w.address)} last={i === me.data!.wallets.length - 1} />
              ))}
            </div>
            <Label>{me.data?.ready ? "Wallet ready" : "Wallet still being set up"}</Label>
          </Card>
        </div>
      </div>
    </Page>
  );
}
