import { describe, expect, it } from "vitest";
import { ApiError } from "./http.ts";
import { mapRampError, providerName } from "./ramps.ts";
import { TMError } from "./tm/errors.ts";

const tm = (status: number, code: string | undefined, message = "upstream", metadata?: Record<string, string>) =>
  new TMError(status, { type: "failed_precondition", code, message, metadata });

function mapped(err: unknown, method = "PAYPAL", direction: "onramp" | "offramp" = "onramp") {
  const out = mapRampError(err, method, direction);
  return out instanceof ApiError ? { status: out.status, code: out.code, message: out.message } : out;
}

describe("ramp error mapping", () => {
  it("maps phone verification, with or without a code", () => {
    expect(mapped(tm(422, "phone_not_verified"))).toMatchObject({ status: 422, code: "phone_not_verified" });
    expect(mapped(tm(422, undefined, "phone number must be verified first"))).toMatchObject({ code: "phone_not_verified" });
    expect(mapped(tm(422, "phone_verification_expired"), "COINBASE", "offramp")).toMatchObject({ code: "phone_verification_expired" });
  });

  it("names the provider's limit when the gateway sends one", () => {
    expect(mapped(tm(422, "amount_above_maximum", "x", { max_amount: "500" }), "APPLE_PAY")).toMatchObject({
      code: "amount_above_maximum",
      message: "That's above Apple Pay's limit of $500. Try a smaller amount.",
    });
    expect(mapped(tm(422, "amount_below_minimum"))).toMatchObject({ message: "That's below PayPal's minimum. Try a larger amount." });
  });

  it("maps provider terms, region and balance problems", () => {
    expect(mapped(tm(422, undefined, "user must accept provider terms"))).toMatchObject({ code: "provider_terms" });
    expect(mapped(tm(403, undefined, "not available in this region"))).toMatchObject({ status: 403, code: "region_unavailable" });
    expect(mapped(tm(422, "insufficient_balance"), "PAYPAL", "offramp")).toMatchObject({ code: "insufficient_balance" });
    expect(mapped(tm(429, undefined))).toMatchObject({ code: "rate_limited" });
  });

  it("passes anything else through unchanged", () => {
    const other = tm(500, undefined, "boom");
    expect(mapRampError(other, "PAYPAL", "onramp")).toBe(other);
    const plain = new Error("x");
    expect(mapRampError(plain, "PAYPAL", "onramp")).toBe(plain);
    expect(providerName("COINBASE")).toBe("Coinbase");
  });
});
