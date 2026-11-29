import { randomBytes } from "node:crypto";
import type { Context } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { findById, sessionVersion, type Customer } from "./customers.ts";
import { env } from "./env.ts";
import { ApiError } from "./http.ts";
import { persistentSecret } from "./secrets.ts";

const COOKIE = "tensho_session";
export const SESSION_MAX_AGE_S = 7 * 24 * 60 * 60;
const COOKIE_OPTIONS = { httpOnly: true, sameSite: "Lax", path: "/", maxAge: SESSION_MAX_AGE_S } as const;

const SESSION_SECRET = persistentSecret("session-secret", () => randomBytes(32).toString("hex")).value;

export interface AppEnv {
  Variables: { customer: Customer };
}

// Secure whenever the site is served over https: APP_URL says so on Fly.io, where TLS ends at Fly's proxy and the
// request reaches this server as plain http. Plain-http localhost keeps working without it.
export function isHttps(c: Context, appUrl = env.APP_URL): boolean {
  return appUrl.startsWith("https:") || new URL(c.req.url).protocol === "https:";
}

interface Session {
  customerId: string;
  version: number;
  issuedAt: number;
  nonce: string;
}

// Logged-out sessions, by nonce, until they would have expired anyway. In memory: one machine serves cryptoshi,
// and a restart forgets them (the 7-day expiry and session_version still apply).
const revoked = new Map<string, number>();

function revoke(session: Session, now = Date.now()): void {
  for (const [nonce, until] of revoked) if (until < now) revoked.delete(nonce);
  revoked.set(session.nonce, (session.issuedAt + SESSION_MAX_AGE_S) * 1000);
}

// The signed cookie carries "<customer id>.<session version>.<issued at, s>.<random nonce>". The nonce makes every
// sign-in a new token (and lets logout revoke just that one), the version lets a password reset or change revoke
// every older session, and the issue time enforces the 7-day lifetime on the server, not only in the browser.
function parse(value: string | false | undefined, now = Date.now()): Session | undefined {
  if (!value) return undefined;
  const parts = value.split(".");
  // Cookies from before the nonce (a bare id, or "<id>.<version>") had no server-side expiry; they sign in again.
  if (parts.length < 4) return undefined;
  const nonce = parts.pop()!;
  const issuedAt = Number(parts.pop());
  const version = Number(parts.pop());
  const customerId = parts.join(".");
  if (!customerId || !nonce || !Number.isInteger(version) || !Number.isInteger(issuedAt)) return undefined;
  const age = now / 1000 - issuedAt;
  if (age > SESSION_MAX_AGE_S || age < -60) return undefined;
  if (revoked.has(nonce)) return undefined;
  return { customerId, version, issuedAt, nonce };
}

async function currentSession(c: Context): Promise<Session | undefined> {
  return parse(await getSignedCookie(c, SESSION_SECRET, COOKIE));
}

/** Issues a fresh session token and ends the one this request came with, if any (ASVS 7.2.4). */
export async function setSession(c: Context, customer: Customer): Promise<void> {
  const previous = await currentSession(c);
  if (previous) revoke(previous);
  const value = [customer.id, sessionVersion(customer), Math.floor(Date.now() / 1000), randomBytes(16).toString("base64url")].join(".");
  await setSignedCookie(c, COOKIE, value, SESSION_SECRET, { ...COOKIE_OPTIONS, secure: isHttps(c) });
}

/** Ends this browser's session on the server too, so a copied cookie stops working at logout. */
export async function clearSession(c: Context): Promise<void> {
  const session = await currentSession(c);
  if (session) revoke(session);
  deleteCookie(c, COOKIE, { path: "/", secure: isHttps(c) });
}

export const requireCustomer = createMiddleware<AppEnv>(async (c, next) => {
  const session = await currentSession(c);
  const customer = session && (await findById(session.customerId));
  if (!customer || sessionVersion(customer) !== session.version) throw new ApiError(401, "unauthenticated", "sign in");
  c.set("customer", customer);
  await next();
});

export function gatewayUserId(customer: Customer): string {
  if (!customer.user_id) throw new ApiError(409, "failed_precondition", "wallet not ready");
  return customer.user_id;
}
