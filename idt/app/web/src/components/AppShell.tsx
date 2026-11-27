import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, ChartCandlestick, Ellipsis, LogOut, PiggyBank, Wallet, X, type LucideIcon } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useAccountEvents } from "../accountEvents.ts";
import { api, ApiError, useMe } from "../api.ts";
import type { Profile } from "../types.ts";
import { QuickTradeProvider } from "./QuickTrade.tsx";
import { Banner, Button, Logo, Spinner } from "./ui.tsx";

interface NavItem {
  to: string;
  label: string;
  shortcut: string;
}

// The bracketed letter is also a keyboard shortcut. cryptoshi is a trading wallet first; the prediction
// pricing (implied distributions and the view journal) is its own group. Ask and Shifts are hidden.
const NAV_GROUPS: { label: string | null; items: NavItem[] }[] = [
  {
    label: null,
    items: [
      { to: "/", label: "Wallet", shortcut: "W" },
      { to: "/jars", label: "Jars", shortcut: "R" },
      { to: "/markets", label: "Markets", shortcut: "M" },
      { to: "/trade", label: "Trade", shortcut: "T" },
      { to: "/send", label: "Send", shortcut: "D" },
      { to: "/add-funds", label: "Add funds", shortcut: "F" },
      { to: "/activity", label: "Activity", shortcut: "Y" },
    ],
  },
  {
    label: "Predictions",
    items: [
      { to: "/predictions", label: "Distributions", shortcut: "P" },
      { to: "/journal", label: "Journal", shortcut: "J" },
    ],
  },
];

const SETTINGS: NavItem = { to: "/settings", label: "Settings", shortcut: "G" };

const NAV: NavItem[] = [...NAV_GROUPS.flatMap((g) => g.items), SETTINGS];

function NavItemLink({ to, label, shortcut }: NavItem) {
  return (
    <NavLink
      to={to}
      end={to === "/" || to === "/predictions"}
      aria-keyshortcuts={shortcut}
      className={({ isActive }) =>
        `flex h-10 items-center gap-2.5 px-2 font-mono text-[14px] no-underline ${
          isActive ? "bg-text text-ink hover:text-ink" : "text-muted hover:bg-line hover:text-text"
        }`
      }
    >
      <span aria-hidden className="kbd-hint opacity-70">[{shortcut}]</span>
      {label}
    </NavLink>
  );
}

// Phones get a bottom tab bar for the five most-used places; everything else sits behind More.
const TABS: { to: string; label: string; icon: LucideIcon }[] = [
  { to: "/", label: "Wallet", icon: Wallet },
  { to: "/markets", label: "Markets", icon: ChartCandlestick },
  { to: "/trade", label: "Trade", icon: ArrowLeftRight },
  { to: "/jars", label: "Jars", icon: PiggyBank },
];

const MORE_GROUPS: { label: string | null; items: { to: string; label: string }[] }[] = [
  {
    label: null,
    items: [
      { to: "/send", label: "Send" },
      { to: "/add-funds", label: "Add funds" },
      { to: "/activity", label: "Activity" },
    ],
  },
  {
    label: "Predictions",
    items: [
      { to: "/predictions", label: "Distributions" },
      { to: "/journal", label: "Journal" },
    ],
  },
  { label: null, items: [{ to: "/settings", label: "Settings" }] },
];

const MORE_PATHS = MORE_GROUPS.flatMap((g) => g.items.map((i) => i.to));

/** True when the path belongs under More (so the More tab shows as active). */
export function isMorePath(pathname: string): boolean {
  return MORE_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

const TAB_CLASS = "flex h-[60px] flex-col items-center justify-center gap-1 font-mono text-[11px] no-underline";

function MobileTabBar({ onMore, moreOpen }: { onMore: () => void; moreOpen: boolean }) {
  const { pathname } = useLocation();
  const moreActive = moreOpen || isMorePath(pathname);
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-edge bg-night/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      {TABS.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === "/"}
          className={({ isActive }) => `${TAB_CLASS} ${isActive && !moreOpen ? "text-text" : "text-faint hover:text-text"}`}
        >
          <Icon aria-hidden className="size-[22px]" />
          {label}
        </NavLink>
      ))}
      <button
        type="button"
        aria-expanded={moreOpen}
        aria-haspopup="dialog"
        onClick={onMore}
        className={`${TAB_CLASS} cursor-pointer border-none bg-transparent ${moreActive ? "text-text" : "text-faint hover:text-text"}`}
      >
        <Ellipsis aria-hidden className="size-[22px]" />
        More
      </button>
    </nav>
  );
}

function MoreSheet({ email, onClose }: { email: string; onClose: () => void }) {
  const signOut = useSignOut();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-end md:hidden">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 cursor-default border-none bg-black/60" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="More"
        className="relative flex max-h-[85dvh] w-full flex-col gap-4 overflow-y-auto border-t border-edge bg-night px-4 pt-4 pb-[calc(env(safe-area-inset-bottom)+16px)]"
      >
        <div className="flex items-center justify-between">
          <span className="font-mono text-[11px] tracking-[0.12em] text-faint uppercase">More</span>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-11 cursor-pointer items-center justify-center border-none bg-transparent text-muted">
            <X aria-hidden className="size-5" />
          </button>
        </div>
        {MORE_GROUPS.map((group, i) => (
          <div key={group.label ?? i} className="flex flex-col">
            {group.label && <span className="mb-1 font-mono text-[10px] tracking-[0.12em] text-faint uppercase">{group.label}</span>}
            {group.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/predictions"}
                onClick={onClose}
                className={({ isActive }) =>
                  `flex h-12 items-center border-b border-line px-1 font-mono text-[15px] no-underline ${isActive ? "text-text" : "text-muted"}`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </div>
        ))}
        <div className="flex items-center gap-3 border border-edge bg-panel p-3">
          <span className="min-w-0 flex-1 truncate text-xs text-muted">{email}</span>
          <button type="button" onClick={signOut} className="flex h-11 cursor-pointer items-center gap-2 border border-edge bg-transparent px-3 text-sm text-text">
            <LogOut aria-hidden className="size-4" />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}

function MobileTopBar({ email }: { email: string }) {
  return (
    <header className="flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center justify-between border-b border-edge bg-night/95 px-4 pt-[env(safe-area-inset-top)] md:hidden">
      <Link to="/" className="text-text no-underline" aria-label="cryptoshi home">
        <Logo />
      </Link>
      <NavLink
        to="/settings"
        aria-label="Account and settings"
        className={({ isActive }) =>
          `flex size-11 items-center justify-center border font-mono text-[12px] uppercase no-underline ${isActive ? "border-text bg-text text-ink hover:text-ink" : "border-edge text-text"}`
        }
      >
        {email.slice(0, 2)}
      </NavLink>
    </header>
  );
}

function useNavShortcuts() {
  const navigate = useNavigate();
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      const item = NAV.find((n) => n.shortcut === e.key.toUpperCase());
      if (item) {
        e.preventDefault();
        navigate(item.to);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);
}

function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async function signOut() {
    await api("/api/logout", { method: "POST" });
    queryClient.clear();
    navigate("/login", { replace: true });
  };
}

function CustomerCard({ email }: { email: string }) {
  const signOut = useSignOut();

  return (
    <div className="flex items-center gap-2.5 rounded-[18px] border border-edge bg-panel p-3.5">
      <div className="flex size-9 shrink-0 items-center justify-center border border-edge font-mono text-[12px] uppercase">
        {email.slice(0, 2)}
      </div>
      <span className="min-w-0 flex-1 truncate text-xs text-muted" title={email}>
        {email}
      </span>
      <button type="button" onClick={signOut} aria-label="Sign out" className="flex text-muted hover:text-text">
        <LogOut aria-hidden className="size-[18px]" />
      </button>
    </div>
  );
}

export function AppShell() {
  const me = useMe();
  const [moreOpen, setMoreOpen] = useState(false);
  const { pathname } = useLocation();
  useNavShortcuts();
  // Close the More sheet whenever the route changes.
  useEffect(() => setMoreOpen(false), [pathname]);
  // Live order, transfer and ramp status from True Markets; polling continues underneath.
  useAccountEvents(me.data?.ready === true);

  if (me.error instanceof ApiError && me.error.status === 401) return <Navigate to="/login" replace />;
  if (me.isPending) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (me.error) {
    return (
      <div className="mx-auto max-w-lg p-12">
        <Banner tone="error" title="cryptoshi is unreachable">
          {me.error.message}
        </Banner>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col md:flex-row">
      <MobileTopBar email={me.data.email} />
      <aside className="hidden w-[232px] shrink-0 flex-col gap-8 border-r border-edge bg-night/95 px-4 py-6 md:flex">
        <Logo />
        <nav className="flex flex-col gap-4" aria-label="Main">
          {NAV_GROUPS.map((group) => (
            <div key={group.label ?? "main"} className="flex flex-col gap-0.5">
              {group.label && <span className="mb-1 px-2 font-mono text-[10px] tracking-[0.12em] text-faint uppercase">{group.label}</span>}
              {group.items.map((item) => (
                <NavItemLink key={item.to} {...item} />
              ))}
            </div>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-3">
          <NavItemLink {...SETTINGS} />
          <CustomerCard email={me.data.email} />
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="flex min-h-full flex-col gap-5 px-4 pt-5 pb-[calc(env(safe-area-inset-bottom)+84px)] md:gap-7 md:px-8 md:py-9 lg:px-12">
          <QuickTradeProvider>
            <Outlet />
          </QuickTradeProvider>
        </div>
      </main>
      <MobileTabBar moreOpen={moreOpen} onMore={() => setMoreOpen((o) => !o)} />
      {moreOpen && <MoreSheet email={me.data.email} onClose={() => setMoreOpen(false)} />}
    </div>
  );
}

function BrandArt() {
  return (
    <div aria-hidden className="pointer-events-none relative mt-auto w-full max-w-[520px] border border-text bg-ink p-3">
      <div className="flex items-center justify-between border-b border-edge pb-2 font-mono text-[11px] text-faint">
        <span>cryptoshi — terminal</span>
        <span>● ● ●</span>
      </div>
      <pre className="m-0 pt-3 font-mono text-[12px] leading-relaxed text-muted">
        {`> fit kalshi BTC 2026-10-30
  strikes 50 · coherence 0.0050
  P(BTC > spot) ............ 52.7%
  median ................ $79,893
> grok x_search --window 60m
  posts 37 · lean negative
  crowd vs market .... divergent
> `}
        <span className="inline-block h-[1em] w-[0.6em] animate-pulse bg-text align-[-0.15em]" />
      </pre>
    </div>
  );
}

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="grid min-h-full md:grid-cols-2">
      <section className="relative hidden flex-col gap-10 overflow-hidden border-r border-line bg-night px-14 py-12 md:flex">
        <Logo />
        <div className="relative flex max-w-[520px] flex-col gap-4">
          <h1 className="m-0 font-display text-[52px] leading-[1.02] font-bold tracking-[-0.03em]">Trade crypto and stocks from one wallet.</h1>
          <p className="m-0 text-lg leading-snug text-muted">
            Buy, sell and send crypto and tokenised stocks on True Markets rails. Prediction-market pricing is there when you want a second opinion.
          </p>
        </div>
        <BrandArt />
      </section>
      <section className="flex items-start justify-center px-5 pt-[calc(env(safe-area-inset-top)+32px)] pb-10 md:items-center md:p-12">
        <div className="flex w-full max-w-[400px] flex-col gap-6">
          <span className="md:hidden">
            <Logo />
          </span>
          <div className="flex flex-col gap-2">
            <h2 className="m-0 font-display text-[26px] font-bold">{title}</h2>
            <p className="m-0 text-[15px] text-muted">{subtitle}</p>
          </div>
          {children}
          <DemoLoginHint />
          <p className="m-0 text-center text-xs text-faint">cryptoshi's wallet is forked from True Markets' Tensho example and runs on True Markets gateway rails.</p>
        </div>
      </section>
    </div>
  );
}

// Only a DRY_RUN server with DEMO_EMAIL/DEMO_PASSWORD set answers with a login (GET /api/demo-login).
function DemoLoginHint() {
  const { data } = useQuery({
    queryKey: ["demo-login"],
    queryFn: () => api<{ demo: { email: string; password: string } | null }>("/api/demo-login"),
    staleTime: Infinity,
    retry: false,
  });
  if (!data?.demo) return null;
  return (
    <p className="m-0 border border-edge bg-panel px-3.5 py-3 text-[13px] text-muted">
      <span className="font-semibold text-text">Reviewer demo:</span> {data.demo.email} / {data.demo.password}. Dry run is on, so trades
      are simulated.
    </p>
  );
}

const INPUT = "h-12 border border-edge bg-panel px-3.5 text-base text-text outline-none focus:border-muted";

export function CredentialsForm({
  endpoint,
  submitLabel,
  newPassword,
}: {
  endpoint: "/api/signup" | "/api/login";
  submitLabel: string;
  newPassword: boolean;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const submit = useMutation({
    mutationFn: (body: { email: string; password: string }) => api<Profile>(endpoint, { method: "POST", body }),
    onSuccess: (profile) => {
      queryClient.setQueryData(["me"], profile);
      navigate("/", { replace: true });
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    submit.mutate({ email: String(form.get("email")), password: String(form.get("password")) });
  }

  return (
    <form onSubmit={onSubmit} className="m-0 flex flex-col gap-4">
      <label className="flex flex-col gap-1.5 text-[13px] text-muted">
        Email
        <input name="email" type="email" required autoComplete="email" className={INPUT} />
      </label>
      <label className="flex flex-col gap-1.5 text-[13px] text-muted">
        Password
        <input
          name="password"
          type="password"
          required
          minLength={newPassword ? 8 : undefined}
          autoComplete={newPassword ? "new-password" : "current-password"}
          className={INPUT}
        />
      </label>
      {submit.error && <p role="alert" className="m-0 text-sm text-down">{submit.error.message}</p>}
      <Button type="submit" disabled={submit.isPending} className="h-[52px]">
        {submit.isPending ? "One moment…" : submitLabel}
      </Button>
    </form>
  );
}

export function Page({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <>
      <header className="flex items-end justify-between gap-6">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="m-0 font-display text-[26px] font-bold tracking-[-0.03em] md:text-[34px]">{title}</h1>
          <p className="m-0 text-sm text-muted md:text-[15px]">{subtitle}</p>
        </div>
        <span className="hidden h-8 shrink-0 items-center gap-2 border border-edge bg-ink px-3 font-mono text-[12px] text-muted md:flex">
          <span className="size-2 rounded-full bg-up" />
          Trading 24/7 on-chain
        </span>
      </header>
      {children}
    </>
  );
}
