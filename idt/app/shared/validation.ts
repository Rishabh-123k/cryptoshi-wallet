import { z } from "zod";

export const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function isAddressOn(chain: string | null, address: string): boolean {
  return (chain === "solana" ? SOLANA_ADDRESS : EVM_ADDRESS).test(address);
}
export const POSITIVE_DECIMAL = /^(?=.*[1-9])\d+(\.\d+)?$/;
export const HEX_SCALAR = /^[0-9a-f]{64}$/i;

// ---- Cash: every dollar stablecoin in the wallet counts as cash (USDC, PYUSD, …). Trades still settle in USDC. ----
export const STABLE_CASH_SYMBOLS = new Set(["USDC", "PYUSD", "USDT", "USDG"]);

export function isStableCash(b: { symbol: string; stable?: boolean }): boolean {
  return b.stable === true || STABLE_CASH_SYMBOLS.has(b.symbol.toUpperCase());
}

// ---- Jars: named pots of cash set aside from the wallet's stablecoin cash (a ledger allocation, nothing moves on-chain) ----

// Whole cents only: "12", "12.5" or "12.50".
export const USD_AMOUNT = /^\d{1,9}(\.\d{1,2})?$/;
export const MAX_JARS = 20;

const usdAmount = z
  .string()
  .regex(USD_AMOUNT, "must be a dollar amount with at most 2 decimals")
  .refine((v) => Number(v) > 0, "must be more than zero");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date like 2026-12-31");
const jarFields = {
  name: z.string().trim().min(1, "is required").max(40),
  emoji: z.string().trim().max(8).nullish(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "must be a hex colour like #2bd68e").nullish(),
  target_usd: usdAmount.nullish(),
  target_date: isoDate.nullish(),
};

export const jarCreateSchema = z.object({ ...jarFields, initial_usd: usdAmount.optional() });
export const jarPatchSchema = z
  .object(jarFields)
  .partial()
  .refine((p) => Object.keys(p).length > 0, { message: "nothing to change" });
export const jarMoveSchema = z.object({ amount: usdAmount, direction: z.enum(["in", "out"]) });

export type JarCreate = z.infer<typeof jarCreateSchema>;
export type JarPatch = z.infer<typeof jarPatchSchema>;
export type JarMove = z.infer<typeof jarMoveSchema>;

/** Dollars (string or number) to whole cents, rounding half away from zero. */
export function toCents(usd: string | number): number {
  return Math.round(Number(usd) * 100);
}

export function centsToUsd(cents: number): string {
  return (cents / 100).toFixed(2);
}

export interface JarTotals {
  cash_cents: number;
  allocated_cents: number;
  // Free cash: what trades and sends may spend without touching jar money.
  available_cents: number;
  // Jar allocations that cash no longer covers (after a trade or send spent jar money).
  over_allocated_cents: number;
}

export function jarTotals(cashCents: number, allocations: number[]): JarTotals {
  const allocated = allocations.reduce((s, c) => s + c, 0);
  return {
    cash_cents: cashCents,
    allocated_cents: allocated,
    available_cents: Math.max(0, cashCents - allocated),
    over_allocated_cents: Math.max(0, allocated - cashCents),
  };
}
