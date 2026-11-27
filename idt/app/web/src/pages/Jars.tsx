import { useState, type FormEvent } from "react";
import { useCreateJar, useDeleteJar, useJars, useMoveJar, useUpdateJar } from "../api.ts";
import { Page } from "../components/AppShell.tsx";
import { Banner, Button, Card, ErrorState, Label, Mono, ProgressBar, Spinner } from "../components/ui.tsx";
import { jarProgress, sanitizeDecimal, usd } from "../format.ts";
import type { Jar } from "../types.ts";

const INPUT = "h-10 border border-edge bg-raised px-3 text-sm text-text outline-none focus:border-muted";
const QUICK_ADD = ["10", "25", "50"];

function dateLabel(d: string): string {
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}


function CreateJar({ freeUsd }: { freeUsd: number }) {
  const create = useCreateJar();
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("");
  const [target, setTarget] = useState("");
  const [date, setDate] = useState("");
  const [initial, setInitial] = useState("");

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    create.mutate(
      {
        name: name.trim(),
        emoji: emoji.trim() || null,
        target_usd: target || null,
        target_date: date || null,
        ...(initial && Number(initial) > 0 ? { initial_usd: initial } : {}),
      },
      {
        onSuccess: () => {
          setName("");
          setEmoji("");
          setTarget("");
          setDate("");
          setInitial("");
        },
      },
    );
  }

  return (
    <Card className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-[17px] font-bold">New jar</h2>
        <span className="text-[13px] text-muted">Set cash aside for something. It stays in your wallet as cash (USDC or PYUSD), just out of your trading cash.</span>
      </div>
      <form onSubmit={onSubmit} className="m-0 grid grid-cols-[64px_1fr] gap-3">
        <label className="flex flex-col gap-1.5 text-[12px] text-muted">
          Emoji
          <input value={emoji} maxLength={4} onChange={(e) => setEmoji(e.target.value)} placeholder="🏖" className={`${INPUT} text-center`} />
        </label>
        <label className="flex flex-col gap-1.5 text-[12px] text-muted">
          Name
          <input value={name} required maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Holiday" className={INPUT} />
        </label>
        <label className="col-span-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <span className="flex flex-col gap-1.5 text-[12px] text-muted">
            Target (optional)
            <input value={target} inputMode="decimal" onChange={(e) => setTarget(sanitizeDecimal(e.target.value))} placeholder="$500" className={`${INPUT} font-mono`} />
          </span>
          <span className="flex flex-col gap-1.5 text-[12px] text-muted">
            By (optional)
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} />
          </span>
          <span className="flex flex-col gap-1.5 text-[12px] text-muted">
            Put in now
            <input value={initial} inputMode="decimal" onChange={(e) => setInitial(sanitizeDecimal(e.target.value))} placeholder="$0" className={`${INPUT} font-mono`} />
          </span>
        </label>
        <span className="col-span-2 flex items-center justify-between gap-3">
          <span className="text-xs text-faint">{usd(freeUsd)} free to set aside</span>
          <Button type="submit" className="h-10 px-5 text-sm" disabled={create.isPending || !name.trim()}>
            {create.isPending ? "Creating…" : "Create jar"}
          </Button>
        </span>
        {create.error && <p role="alert" className="col-span-2 m-0 text-sm text-down">{create.error.message}</p>}
      </form>
    </Card>
  );
}

function EditJar({ jar, onDone }: { jar: Jar; onDone: () => void }) {
  const update = useUpdateJar();
  const [name, setName] = useState(jar.name);
  const [emoji, setEmoji] = useState(jar.emoji ?? "");
  const [target, setTarget] = useState(jar.target_usd ? String(Number(jar.target_usd)) : "");
  const [date, setDate] = useState(jar.target_date ?? "");
  return (
    <form
      className="m-0 flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        update.mutate(
          { id: jar.id, name: name.trim(), emoji: emoji.trim() || null, target_usd: target || null, target_date: date || null },
          { onSuccess: onDone },
        );
      }}
    >
      <div className="grid grid-cols-[56px_1fr] gap-2">
        <input aria-label="Emoji" value={emoji} maxLength={4} onChange={(e) => setEmoji(e.target.value)} className={`${INPUT} text-center`} />
        <input aria-label="Name" value={name} required maxLength={40} onChange={(e) => setName(e.target.value)} className={INPUT} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <input aria-label="Target" value={target} inputMode="decimal" placeholder="Target $" onChange={(e) => setTarget(sanitizeDecimal(e.target.value))} className={`${INPUT} font-mono`} />
        <input aria-label="Target date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} />
      </div>
      {update.error && <span className="text-xs text-down">{update.error.message}</span>}
      <span className="flex gap-2">
        <Button type="submit" className="h-8 px-3 text-xs" disabled={update.isPending || !name.trim()}>
          Save
        </Button>
        <Button variant="secondary" className="h-8 px-3 text-xs" onClick={onDone}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

function JarCard({ jar, freeUsd, overAllocated }: { jar: Jar; freeUsd: number; overAllocated: boolean }) {
  const move = useMoveJar();
  const remove = useDeleteJar();
  const [editing, setEditing] = useState(false);
  const [outAmount, setOutAmount] = useState("");
  const progress = jarProgress(jar.allocated_usd, jar.target_usd);
  const held = Number(jar.allocated_usd);
  const err = move.error ?? remove.error;

  return (
    <Card className="flex flex-col gap-4 p-5">
      {editing ? (
        <EditJar jar={jar} onDone={() => setEditing(false)} />
      ) : (
        <div className="flex items-start justify-between gap-3">
          <span className="flex items-center gap-3">
            <span aria-hidden className="flex size-10 items-center justify-center border border-edge bg-raised text-xl">
              {jar.emoji || "🫙"}
            </span>
            <span className="flex flex-col gap-0.5">
              <span className="text-[16px] font-bold">{jar.name}</span>
              <span className="text-xs text-muted">{jar.target_date ? `by ${dateLabel(jar.target_date)}` : "No deadline"}</span>
            </span>
          </span>
          <span className="flex gap-1.5">
            <Button variant="secondary" className="h-8 px-3 text-xs" onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button
              variant="secondary"
              className="h-8 px-3 text-xs"
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm(`Delete "${jar.name}"? Its ${usd(held)} goes back to your trading cash.`)) remove.mutate(jar.id);
              }}
            >
              Delete
            </Button>
          </span>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="flex items-baseline justify-between gap-3">
          <Mono className="text-[26px]">{usd(held)}</Mono>
          {jar.target_usd && <Mono className="text-sm text-muted">of {usd(jar.target_usd)}</Mono>}
        </span>
        {progress !== null && <ProgressBar value={progress} color={jar.color} />}
        {progress !== null && <span className="text-xs text-faint">{Math.round(progress * 100)}% of target</span>}
        {overAllocated && Number(jar.covered_usd) < held && (
          <span className="text-xs text-amber">Only {usd(jar.covered_usd)} of this is still backed by cash.</span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {QUICK_ADD.map((amt) => (
          <Button
            key={amt}
            variant="secondary"
            className="h-8 border-up/40 px-3 text-xs text-up hover:bg-up hover:text-ink"
            disabled={move.isPending || Number(amt) > freeUsd}
            title={Number(amt) > freeUsd ? `Only ${usd(freeUsd)} of cash is free` : undefined}
            onClick={() => move.mutate({ id: jar.id, amount: amt, direction: "in" })}
          >
            +${amt}
          </Button>
        ))}
        <span className="ml-auto flex items-center gap-1.5">
          <input
            aria-label={`Amount to move out of ${jar.name}`}
            value={outAmount}
            inputMode="decimal"
            placeholder="$"
            onChange={(e) => setOutAmount(sanitizeDecimal(e.target.value))}
            className="h-8 w-20 border border-edge bg-raised px-2 font-mono text-xs text-text outline-none focus:border-muted"
          />
          <Button
            variant="secondary"
            className="h-8 px-3 text-xs"
            disabled={move.isPending || held <= 0}
            onClick={() =>
              move.mutate(
                { id: jar.id, amount: outAmount && Number(outAmount) > 0 ? outAmount : jar.allocated_usd, direction: "out" },
                { onSuccess: () => setOutAmount("") },
              )
            }
          >
            {outAmount && Number(outAmount) > 0 ? "Move out" : "Move all out"}
          </Button>
        </span>
      </div>
      {err && <span role="alert" className="text-xs text-down">{err.message}</span>}
    </Card>
  );
}

export function Jars() {
  const jars = useJars();
  const d = jars.data;
  const free = d ? Number(d.available_usd) : 0;
  const over = d ? Number(d.over_allocated_usd) > 0 : false;
  return (
    <Page title="Jars" subtitle="Put cash aside for goals. Jar money stays in your wallet but out of your trading cash.">
      {jars.error && <ErrorState title="Couldn't load your jars" error={jars.error} onRetry={() => void jars.refetch()} retrying={jars.isFetching} />}
      {jars.isLoading && <Spinner />}
      {d && (
        <>
          <Card className="grid grid-cols-3 gap-3 p-4 md:gap-5 md:p-6">
            <div className="flex flex-col gap-1">
              <Label>Cash (USDC + PYUSD)</Label>
              <Mono className="text-[17px] md:text-[24px]">{usd(d.cash_usd)}</Mono>
            </div>
            <div className="flex flex-col gap-1">
              <Label>In jars</Label>
              <Mono className="text-[17px] md:text-[24px]">{usd(d.allocated_usd)}</Mono>
            </div>
            <div className="flex flex-col gap-1">
              <Label>Not in jars</Label>
              <Mono className="text-[17px] text-up md:text-[24px]">{usd(d.available_usd)}</Mono>
            </div>
          </Card>
          {over && (
            <Banner title="Your jars hold more than your cash">
              A trade or send spent {usd(d.over_allocated_usd)} of jar money. Jars keep their amounts, so move money out or add cash to cover them.
            </Banner>
          )}
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[1fr_1.4fr] lg:gap-5">
            <CreateJar freeUsd={free} />
            <div className="grid grid-cols-1 gap-4">
              {d.jars.map((j) => (
                <JarCard key={j.id} jar={j} freeUsd={free} overAllocated={over} />
              ))}
              {d.jars.length === 0 && (
                <Card className="p-6 text-sm text-muted">No jars yet. Create one for a holiday, rent or an emergency fund.</Card>
              )}
            </div>
          </div>
          <p className="m-0 text-xs text-faint">
            Jars are a label on your cash, not a separate account: nothing moves on-chain. Trades and sends warn you before they use jar money.
          </p>
        </>
      )}
    </Page>
  );
}
