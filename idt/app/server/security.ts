import type { Context, MiddlewareHandler } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { ApiError } from "./http.ts";

/**
 * Response headers for every response (OWASP Secure Headers project, ASVS 5.0 V3.4). The CSP allows only what the
 * web app loads: its own scripts, styles, service worker and manifest; Google Fonts (web/index.html); data: URIs;
 * and https images, because token icons come from whatever host the True Markets catalog names. Inline scripts
 * and styles are not allowed: the Vite build has none, and React sets style props through the CSSOM, which CSP
 * doesn't govern. HSTS and upgrade-insecure-requests only when the site is https, so localhost http keeps working.
 */
export function securityHeaders(appUrl: string): MiddlewareHandler {
  const https = appUrl.startsWith("https:");
  return secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      connectSrc: ["'self'"],
      workerSrc: ["'self'"],
      manifestSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      ...(https && { upgradeInsecureRequests: [] }),
    },
    strictTransportSecurity: https ? "max-age=63072000; includeSubDomains" : false,
    xFrameOptions: "DENY",
    referrerPolicy: "strict-origin-when-cross-origin",
    // Add Funds opens the ramp provider in a new tab and then points it at the provider page; allow-popups keeps
    // that working while still isolating this window from cross-origin openers.
    crossOriginOpenerPolicy: "same-origin-allow-popups",
    permissionsPolicy: {
      accelerometer: [],
      autoplay: [],
      bluetooth: [],
      camera: [],
      displayCapture: [],
      geolocation: [],
      gyroscope: [],
      hid: [],
      magnetometer: [],
      microphone: [],
      midi: [],
      payment: [],
      publickeyCredentialsGet: [],
      serial: [],
      usb: [],
      xrSpatialTracking: [],
      browsingTopics: [],
      // The deposit page copies the wallet address.
      clipboardWrite: ["self"],
    },
  });
}

/** API answers carry balances and session-bound data: never cached by the browser, the service worker or a proxy. */
export const noStore: MiddlewareHandler = async (c, next) => {
  await next();
  c.res.headers.set("Cache-Control", "no-store");
};

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function sameHost(origin: string, c: Context): boolean {
  try {
    return new URL(origin).host === c.req.header("host");
  } catch {
    return false;
  }
}

/**
 * CSRF defence for every state-changing /api request (ASVS 5.0 V3.5). A browser always names the page's origin in
 * Origin on a cross-site POST, and the JSON body parser doesn't check Content-Type, so a cross-site text/plain form
 * would otherwise get through with the Lax cookie stripped only on some browsers. Allowed: Origin equal to APP_URL's
 * origin or to this request's own host (the Vite dev proxy on localhost:5173 keeps Host as localhost:5173, which is
 * also the default APP_URL). Without Origin, Sec-Fetch-Site must be same-origin or none. A request with neither
 * header isn't from a browser that would attach the session cookie on its own (curl, tests, demo:seed), so it passes.
 */
export function sameOriginWrites(appUrl: string): MiddlewareHandler {
  const allowed = new URL(appUrl).origin;
  return async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next();
    const origin = c.req.header("origin");
    const site = c.req.header("sec-fetch-site");
    const ok = origin !== undefined ? origin === allowed || sameHost(origin, c) : site === undefined || site === "same-origin" || site === "none";
    if (!ok) throw new ApiError(403, "permission_denied", "cross-site request refused", { code: "cross_site" });
    await next();
  };
}
