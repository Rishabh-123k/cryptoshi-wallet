import { randomBytes } from "node:crypto";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppDeps } from "../app.ts";
import {
  createCustomer,
  EmailTaken,
  findByEmail,
  findById,
  resetTokens,
  setGatewayUser,
  setPassword,
  verifyPassword,
  type Customer,
} from "../customers.ts";
import { newPasswordHash, normalizeEmail } from "../customer-model.ts";
import { env } from "../env.ts";
import { ApiError, parseJson } from "../http.ts";
import { clientIp, SlidingWindow } from "../rate-limit.ts";
import { clearSession, requireCustomer, setSession, type AppEnv } from "../session.ts";
import { TMError } from "../tm/errors.ts";
import { signerPublicKeyCompressedHex } from "../tm/stamp.ts";

// ASVS 6.2.1 and 6.2.9: at least 8 characters, and anything up to 256 (well past the 64 it asks to allow).
const newPassword = z.string().min(8).max(256);
const signupBody = z.object({ email: z.email().max(320), password: newPassword });
const loginBody = z.object({ email: z.string().min(1).max(320), password: z.string().min(1).max(256) });
const forgotBody = z.object({ email: z.string().min(1).max(320) });
const resetBody = z.object({ token: z.string().min(16).max(128), password: newPassword });
const changeBody = z
  .object({ current_password: z.string().min(1).max(256), new_password: newPassword })
  .refine((b) => b.current_password !== b.new_password, { message: "must differ from the current password", path: ["new_password"] });

// Same answer whether or not the account exists, so this can't be used to discover emails.
const FORGOT_REPLY = {
  message: "If an account exists for that email, a reset link was printed to the terminal running the cryptoshi server.",
};

const MINUTE = 60_000;

/**
 * Per-IP limits count every attempt; per-account limits count failed password checks only, so a reviewer signing
 * in to the shared demo account isn't locked out by other reviewers who signed in correctly. All windows slide,
 * and a 429 carries Retry-After. Exported for the tests and docs/security.md.
 */
export const AUTH_LIMITS = {
  loginPerIp: { limit: 30, windowMs: 15 * MINUTE },
  loginFailuresPerEmail: { limit: 10, windowMs: 15 * MINUTE },
  signupPerIp: { limit: 10, windowMs: 60 * MINUTE },
  forgotPerIp: { limit: 10, windowMs: 15 * MINUTE },
  forgotPerEmail: { limit: 3, windowMs: 15 * MINUTE },
  resetPerIp: { limit: 20, windowMs: 15 * MINUTE },
  changeFailuresPerAccount: { limit: 5, windowMs: 15 * MINUTE },
} as const;

const limiter = ({ limit, windowMs }: { limit: number; windowMs: number }) => new SlidingWindow(limit, windowMs);

function throttle(...checks: [SlidingWindow, string][]): void {
  const wait = Math.max(0, ...checks.map(([w, key]) => w.retryAfter(key)));
  if (wait > 0) {
    throw new ApiError(429, "resource_exhausted", `too many attempts, try again in ${Math.ceil(wait / 60)} min`, {
      code: "rate_limited",
      headers: { "Retry-After": String(wait) },
    });
  }
}

// A sign-in for an unknown email still runs one scrypt, so the answer takes as long as a wrong password would.
let decoy: Customer | undefined;
function decoyCustomer(): Customer {
  decoy ??= { password: newPasswordHash(randomBytes(16).toString("hex")) } as Customer;
  return decoy;
}

function profile(customer: Customer) {
  return { email: customer.email, wallets: customer.wallets, ready: customer.user_id !== null };
}

async function openAccount(email: string, password: string): Promise<Customer> {
  try {
    return await createCustomer(email, password);
  } catch (err) {
    if (err instanceof EmailTaken) throw new ApiError(409, "already_exists", err.message);
    throw err;
  }
}

export function authRoutes({ gateway, notifyPasswordReset }: Pick<AppDeps, "gateway" | "notifyPasswordReset">) {
  const resets = resetTokens();
  const limits = {
    loginPerIp: limiter(AUTH_LIMITS.loginPerIp),
    loginFailuresPerEmail: limiter(AUTH_LIMITS.loginFailuresPerEmail),
    signupPerIp: limiter(AUTH_LIMITS.signupPerIp),
    forgotPerIp: limiter(AUTH_LIMITS.forgotPerIp),
    forgotPerEmail: limiter(AUTH_LIMITS.forgotPerEmail),
    resetPerIp: limiter(AUTH_LIMITS.resetPerIp),
    changeFailuresPerAccount: limiter(AUTH_LIMITS.changeFailuresPerAccount),
  };
  // Counted before the body is read, so a flood of malformed requests is limited too.
  const perIp = (w: SlidingWindow) => async (c: Context, next: () => Promise<void>) => {
    const ip = clientIp(c);
    throttle([w, ip]);
    w.hit(ip);
    await next();
  };

  // Seating is idempotent on external_ref_id, so a failed attempt is finished by sending the same create again.
  async function seatGatewayUser(customer: Customer) {
    try {
      const user = await gateway.createOrganizationUser(customer.external_ref_id, signerPublicKeyCompressedHex);
      return profile(await setGatewayUser(customer.id, user));
    } catch (err) {
      if (!(err instanceof TMError)) throw err;
      return { ...profile(customer), warning: err.message };
    }
  }

  return new Hono<AppEnv>()
    .post("/signup", perIp(limits.signupPerIp), async (c) => {
      const { email, password } = await parseJson(c, signupBody);
      const customer = await openAccount(email, password);
      await setSession(c, customer);
      return c.json(await seatGatewayUser(customer), 201);
    })
    .post("/login", perIp(limits.loginPerIp), async (c) => {
      const { email, password } = await parseJson(c, loginBody);
      const key = normalizeEmail(email);
      throttle([limits.loginFailuresPerEmail, key]);
      const customer = await findByEmail(email);
      // Always one scrypt, so an unknown email costs the same time as a known one.
      const valid = verifyPassword(customer ?? decoyCustomer(), password);
      if (!customer || !valid) {
        limits.loginFailuresPerEmail.hit(key);
        throw new ApiError(401, "unauthenticated", "email or password is incorrect");
      }
      limits.loginFailuresPerEmail.reset(key);
      await setSession(c, customer);
      return c.json(customer.user_id ? profile(customer) : await seatGatewayUser(customer));
    })
    .post("/password/forgot", perIp(limits.forgotPerIp), async (c) => {
      const { email } = await parseJson(c, forgotBody);
      const key = normalizeEmail(email);
      throttle([limits.forgotPerEmail, key]);
      limits.forgotPerEmail.hit(key);
      const customer = await findByEmail(email);
      const token = customer ? await resets.issue(customer.id) : null;
      if (customer && token) {
        notifyPasswordReset(customer.email, `${env.APP_URL}/reset-password?token=${encodeURIComponent(token)}`);
      }
      return c.json(FORGOT_REPLY, 202);
    })
    .post("/password/reset", perIp(limits.resetPerIp), async (c) => {
      const { token, password } = await parseJson(c, resetBody);
      const id = await resets.consume(token);
      if (!id || !(await findById(id))) throw new ApiError(400, "invalid_argument", "this reset link is invalid or has expired", { code: "reset_invalid" });
      const customer = await setPassword(id, password);
      await setSession(c, customer);
      return c.json(profile(customer));
    })
    // Changing the password bumps session_version like a reset does: this browser gets a fresh cookie and
    // every other signed-in session is revoked.
    .post("/password/change", requireCustomer, async (c) => {
      const { current_password, new_password } = await parseJson(c, changeBody);
      throttle([limits.changeFailuresPerAccount, c.var.customer.id]);
      if (!verifyPassword(c.var.customer, current_password)) {
        limits.changeFailuresPerAccount.hit(c.var.customer.id);
        throw new ApiError(401, "unauthenticated", "current password is incorrect", { code: "wrong_password" });
      }
      const customer = await setPassword(c.var.customer.id, new_password);
      await setSession(c, customer);
      return c.json(profile(customer));
    })
    .post("/logout", async (c) => {
      await clearSession(c);
      return c.body(null, 204);
    })
    .get("/me", requireCustomer, (c) => c.json(profile(c.var.customer)));
}
