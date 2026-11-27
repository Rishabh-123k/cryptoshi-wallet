import { ApiError } from "./http.ts";
import { TMError } from "./tm/errors.ts";
import type { RampPaymentMethod } from "./tm/types.ts";

export const ONRAMP_PROVIDERS = ["PAYPAL", "APPLE_PAY", "GOOGLE_PAY", "COINBASE"] as const satisfies readonly RampPaymentMethod[];
// Apple Pay and Google Pay are onramp-only upstream.
export const OFFRAMP_PROVIDERS = ["PAYPAL", "COINBASE"] as const satisfies readonly RampPaymentMethod[];

const NAMES: Record<RampPaymentMethod, string> = {
  PAYPAL: "PayPal",
  APPLE_PAY: "Apple Pay",
  GOOGLE_PAY: "Google Pay",
  COINBASE: "Coinbase",
};

export function providerName(method: string): string {
  return NAMES[method as RampPaymentMethod] ?? method;
}

export type RampErrorCode =
  | "phone_not_verified"
  | "phone_verification_expired"
  | "provider_terms"
  | "amount_below_minimum"
  | "amount_above_maximum"
  | "guest_checkout_limit_exceeded"
  | "guest_checkout_unavailable"
  | "region_unavailable"
  | "insufficient_balance"
  | "chain_not_supported"
  | "rate_limited";

const fail = (status: 403 | 422 | 429, type: string, code: RampErrorCode, message: string) => new ApiError(status, type, message, { code });

// The provider's limit when the gateway sent one in metadata ("min_amount", "maximum", …); null otherwise.
function limitFrom(metadata: Record<string, string> | undefined, kind: "min" | "max"): string | null {
  if (!metadata) return null;
  for (const [key, value] of Object.entries(metadata)) {
    if (key.toLowerCase().includes(kind) && Number.isFinite(Number(value))) return value;
  }
  return null;
}

/**
 * Provider preconditions (phone verification, accepted terms, limits, region) mapped to codes and messages a
 * customer can act on. Anything unrecognised passes through unchanged, so the gateway's own message shows.
 */
export function mapRampError(err: unknown, method: string, direction: "onramp" | "offramp"): unknown {
  if (!(err instanceof TMError)) return err;
  const provider = providerName(method);
  const code = err.body.code ?? "";
  const text = err.message;
  const min = limitFrom(err.body.metadata, "min");
  const max = limitFrom(err.body.metadata, "max");

  if (code === "phone_not_verified" || (!code && /phone/i.test(text) && /verif/i.test(text) && !/expired/i.test(text))) {
    return fail(
      422,
      "failed_precondition",
      "phone_not_verified",
      `${provider} needs a verified phone number on this wallet's True Markets account before it can take a payment. cryptoshi can't verify phones yet, so send crypto to your wallet address instead.`,
    );
  }
  if (code === "phone_verification_expired") {
    return fail(422, "failed_precondition", "phone_verification_expired", `The phone verification ${provider} relies on has expired. It has to be renewed before another ${direction === "onramp" ? "top-up" : "cash-out"}.`);
  }
  if (/terms/i.test(text) && /accept/i.test(text)) {
    return fail(422, "failed_precondition", "provider_terms", `Accept ${provider}'s terms on the provider page first, then try again.`);
  }
  if (code === "amount_below_minimum") {
    return fail(422, "failed_precondition", "amount_below_minimum", `That's below ${provider}'s minimum${min ? ` of $${min}` : ""}. Try a larger amount.`);
  }
  if (code === "amount_above_maximum") {
    return fail(422, "failed_precondition", "amount_above_maximum", `That's above ${provider}'s limit${max ? ` of $${max}` : ""}. Try a smaller amount.`);
  }
  if (code === "guest_checkout_limit_exceeded") {
    return fail(
      422,
      "failed_precondition",
      "guest_checkout_limit_exceeded",
      `You've reached ${provider}'s guest-checkout limit${max ? ` ($${max})` : ""}. Try a smaller amount, or another method.`,
    );
  }
  if (code === "guest_checkout_unavailable") {
    return fail(422, "failed_precondition", "guest_checkout_unavailable", `${provider} guest checkout isn't available for this account or region right now. Try another method.`);
  }
  if (code === "country_restricted" || (err.status === 403 && /country|region|restricted|jurisdiction/i.test(text))) {
    return fail(403, "permission_denied", "region_unavailable", `${provider} isn't available in your region through True Markets.`);
  }
  if (code === "insufficient_balance") {
    return fail(422, "failed_precondition", "insufficient_balance", "This wallet doesn't hold enough USDC to cash out that amount. Lower it, or add USDC first.");
  }
  if (code === "chain_not_supported") {
    return fail(422, "failed_precondition", "chain_not_supported", `${provider} can't settle on that network.`);
  }
  if (err.status === 429) return fail(429, "resource_exhausted", "rate_limited", "True Markets is rate limiting money movement. Wait a minute and retry.");
  return err;
}
