# cryptoshi security notes

Last reviewed: 2026-11-29. References: [OWASP ASVS 5.0](https://github.com/OWASP/ASVS/tree/master/5.0/en) (level 2 target) and the [OWASP Secure Headers project](https://owasp.org/www-project-secure-headers/) (its `ci/headers_add.json` recommended values).

## Threat model

There are two very different deployments of the same code.

| | Local app (your laptop) | Public demo (Fly.io) |
|---|---|---|
| Money | **LIVE.** `DRY_RUN=false` in `idt/app/.env`, so orders, sends and cash-outs sign and execute on mainnet, within `MAX_ORDER_USD` and `MAX_TOTAL_USD` | Simulated. `fly.toml` sets `DRY_RUN=true`, and `deploy/start.sh` refuses `false` |
| Wallet signer key | `idt/app/data/wallet-signer-key`. It signs for every real customer wallet | Its own fresh `WALLET_SIGNER_KEY` (Fly secret), generated for the demo only |
| Accounts | Real customers in `data/customers.json` (or your private Postgres) | Its own Supabase project: the reviewer account and anyone who signs up there. Local accounts are never imported |
| Who can reach it | Only this machine (localhost) | Anyone on the internet |
| Main risks | Malware or another local user reading `data/` or `.env`; a cross-site page driving the API through your signed-in browser (CSRF); a leaked key in git | Credential stuffing and brute force; CSRF and clickjacking; XSS through third-party data (token names and icons); the demo ever holding the live key or real accounts |

The most important rule is **demo isolation**. A compromise of the public demo (its database, its Fly secrets or its process) must never reach the live wallets. So the demo shares nothing secret with the local app: no signer key, no session secret, no database, no customer file.

## Controls implemented

### Demo isolation
| Control | Where |
|---|---|
| `FORBIDDEN_SIGNER_PUBKEYS`: the server (and `demo:seed`) refuses to load a signer whose public key is listed. `fly.toml` lists the local signer's public key, and `start.sh` refuses to boot while the list is empty | `server/env.ts`, `server/tm/stamp.ts`, `deploy/start.sh`, `fly.toml` |
| `npm run signer:pubkey` prints only the local signer's compressed public key, never the private key, and never creates one | `server/signer-pubkey.ts` |
| `db:import` refuses without `CRYPTOSHI_IMPORT_CONFIRM=copy-real-accounts`, before connecting | `server/db-tool.ts` |
| `demo:seed` refuses to seed a database without an explicit `WALLET_SIGNER_KEY`, so demo wallets are never bound to the local key | `server/demo-seed.ts` |
| DEPLOY.md generates a fresh signer key and session secret, and uses a separate Supabase project | `DEPLOY.md`, `supabase/README.md` |
| DRY_RUN is forced on the demo, and the server prints a loud banner when it is off | `deploy/start.sh`, `server/index.ts` |

### Authentication (ASVS V6)
| Control | ASVS 5.0 |
|---|---|
| Passwords are 8 to 256 characters on sign-up, reset and change | 6.2.1 (at least 8), 6.2.9 (at least 64 allowed) |
| scrypt (N=2^14, r=8, p=1, 16-byte random salt, 32-byte key), compared with `timingSafeEqual` (`server/customer-model.ts`) | V11.4 password storage; see the gaps for the cost parameter |
| Rate limits, in-memory sliding windows, answering 429 with `Retry-After` (`AUTH_LIMITS` in `server/routes/auth.ts`): sign-in 30 per IP per 15 min and 10 *failed* per email per 15 min; sign-up 10 per IP per hour; reset requests 10 per IP and 3 per email per 15 min; reset 20 per IP per 15 min; password change 5 failed per account per 15 min | 6.1.1, 6.3.1 |
| Generic answers. Sign-in says "email or password is incorrect" for both cases, and an unknown email still runs one decoy scrypt, so the timing matches. "Forgot password" always answers 202 with the same body, and the per-email limit applies to unknown emails too | 6.3.8 (L3), partially: sign-up still says the email is taken |
| Reset links: 32 random bytes, stored hashed, single use, 15 minutes, one per account per 30 s | 6.4.3 |

On Fly.io, the IP is read from `Fly-Client-IP`, which Fly's edge sets. Anywhere else that header is ignored (a client could forge it), and the socket's peer address is used.

### Session management (ASVS V7) and cookies (V3.3)
| Control | ASVS 5.0 |
|---|---|
| The signed cookie carries the customer id, the session version, the issue time and a 16-byte random nonce. Every sign-in mints a new token and revokes the one the request came with | 7.2.4 |
| Logout revokes the token on the server (by nonce), not only in the browser | 7.4.1 |
| A 7-day absolute lifetime, enforced on the server from the issue time | 7.3.2 |
| A password reset or change bumps `session_version`, which ends every other session | 7.4.3 (exceeded: automatic, not optional) |
| Cookie flags: `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` when `APP_URL` or the request is https (plain-http localhost keeps working) | 3.3.1, 3.3.2, 3.3.4 |

### CSRF (ASVS V3.5)
Every state-changing `/api` request (anything but GET, HEAD and OPTIONS) needs one of these:
- an `Origin` equal to `APP_URL`'s origin or to the request's own `Host`. This covers the Vite dev proxy: the browser is on `localhost:5173`, which is the default `APP_URL`, and the proxy keeps that Host;
- no `Origin`, and `Sec-Fetch-Site` of `same-origin` or `none`;
- neither header. That's not a browser that would attach the cookie by itself (curl, tests, `demo:seed`).

Anything else gets a 403 with `code: "cross_site"`. This matters because `parseJson` doesn't check `Content-Type`, so a cross-site `text/plain` form post would otherwise reach the JSON routes. `server/security.ts` (`sameOriginWrites`). ASVS 3.5.1 to 3.5.3.

### Response headers (ASVS V3.4, OWASP Secure Headers)
Set on every response by `hono/secure-headers` (`server/security.ts`):

| Header | Value |
|---|---|
| Content-Security-Policy | `default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`, plus `upgrade-insecure-requests` on https (3.4.3, 3.4.6) |
| Strict-Transport-Security | `max-age=63072000; includeSubDomains`, only when `APP_URL` is https (3.4.1) |
| X-Content-Type-Options | `nosniff` (3.4.4) |
| Referrer-Policy | `strict-origin-when-cross-origin` (3.4.5) |
| X-Frame-Options | `DENY` (legacy browsers; `frame-ancestors` is the real control) |
| Permissions-Policy | camera, microphone, geolocation, payment, USB, serial, HID, MIDI, sensors, display capture, autoplay, publickey-credentials-get and browsing-topics off; `clipboard-write=(self)` for the deposit address copy button |
| Cross-Origin-Opener-Policy | `same-origin-allow-popups`. Add Funds opens the ramp provider in a tab it then navigates |
| Cross-Origin-Resource-Policy, Origin-Agent-Cluster, X-DNS-Prefetch-Control, X-Permitted-Cross-Domain-Policies, X-XSS-Protection: 0 | Hono defaults, which match the OWASP list |
| Cache-Control on `/api/*` | `no-store` (balances and session-bound data are never cached) |

The CSP was checked against a production build: it has no inline scripts or styles (React sets `style` props through the CSSOM, which CSP doesn't govern), the only external hosts are Google Fonts, and the login page renders in headless Chrome with no CSP violations. `img-src https:` is broad on purpose: token icons come from whatever hosts the True Markets catalog names.

### Money movement (server-side)
| Flow | DRY_RUN | Per-movement cap | Total cap | Confirmation |
|---|---|---|---|---|
| Orders (`routes/orders.ts`) | Execute journals a dry run and signs nothing | `MAX_ORDER_USD` on prepare (buy stake, sell quoted proceeds, stake for views) | `MAX_TOTAL_USD` at execute, serialized, against the journal's live total; journaled before signing | 60 s token bound to the quote, the customer and the evidence version |
| Order cancels | Not sent upstream | n/a (no money moves) | n/a | 60 s token |
| Sends (`routes/transfers.ts`) | Execute returns 403 | `MAX_ORDER_USD` on prepare and execute (added 2026-11-29; stables at $1, other tokens at the polled price, unpriced tokens refused live) | `MAX_TOTAL_USD` at execute, serialized, against the journal total plus this process's live sends (added 2026-11-29) | None (see gaps) |
| Cash-outs (`routes/ramps.ts`) | Simulated; prepare and execute of a real one return 403 | `MAX_ORDER_USD` at create | `MAX_TOTAL_USD` at execute, serialized, against the journal total plus this process's cash-outs | 60 s token |
| On-ramps | Nothing is signed: the customer pays on the provider's page | Provider limits | n/a | n/a |

## Known gaps

1. **Sign-up reveals that an email is registered** (409 "already exists"). Fixing it needs an email-verification flow, and there's no mailer. Sign-up is rate-limited per IP. (ASVS 6.3.8 is L3.)
2. **No MFA.** ASVS 5.0 L2 requires it (V6.3 intro, 6.3.3). Not implemented.
3. **No common or breached password check** (6.2.4 L1: the top 3,000 common passwords; 6.2.12 L2: a breached-password list). Only the length rule is enforced.
4. **scrypt cost is N=2^14.** The OWASP Password Storage Cheat Sheet now says N=2^17 (128 MiB per hash). Raising it needs a parameter-tagged hash format plus a rehash on login, and the memory is significant on a 1 GB machine. `scryptSync` also blocks the event loop for each attempt, which the rate limits bound.
5. **Rate limits and logout revocations are in memory.** A restart forgets them (the 7-day expiry and `session_version` still hold). They assume one machine (`fly deploy --ha=false`).
6. **Targeted lockout.** 10 failed sign-ins lock that email for up to 15 minutes. Someone could lock the shared reviewer account on purpose. This is the ASVS 6.1.1 trade-off; the window is short.
7. **No idle timeout,** only the 7-day absolute lifetime (ASVS 7.3.1). No `__Host-` cookie prefix (3.3.3): it would break plain-http localhost and sign everyone out.
8. **Sends have no confirmation token.** Orders and cash-outs do. A send executes from the prepared transfer id with the session, behind the CSRF check and the caps. Adding a token needs a web change on `/send`.
9. **The total cap isn't one ledger.** Trades are journaled in the engine and persist. Live sends and cash-outs are each tallied in their own route's memory on top of that journal total, so a restart resets those two tallies, and they don't see each other's tally. All three limits still apply on every movement.
10. **Third parties.** Google Fonts gets every visitor's IP (self-hosting the fonts would remove that), and `img-src` allows any https host.
11. **Password reset links go to the server's log** (no mailer). On Fly, that is `fly logs`, readable by whoever holds the Fly account.
12. **Supabase:** the server connects as the `postgres` role. RLS is on with no policies, which only protects against the anon and authenticated keys.

## Incident: secrets committed to `idt/.env.example`

- **What:** an xAI API key was committed to `idt/.env.example` in commit `5302a97 (now 048d2b1 after the history rewrite; the key value is REDACTED in every commit)` (2026-10-24, "Modify .env.example with new API and Snowflake keys") and pushed to the public GitHub repo. It stayed in the file until `f8cff29` blanked it. It is still in git history (`origin/main`).
- **Action required (owner):** revoke the key at **console.x.ai** and create a new one. Keep the new one only in `idt/.env` and as a Fly secret. Treat the old key as compromised whatever happens to history.
- **Also check:** in the same file's history, `SNOWFLAKE_PASSWORD` had a non-empty value in commits `40022b9` and `217b2bf` that doesn't look like a placeholder (inferred from its shape; the value was not read here). Rotate that Snowflake password too, unless you know it was a dummy.
- **History rewrite:** pending the owner's decision (for example `git filter-repo` on `idt/.env.example`, then a force-push, then asking collaborators to re-clone). Revocation is what actually contains the leak. A rewrite only reduces exposure, because forks and caches may already hold the key.
- The keys themselves are deliberately not reproduced in this document.

## Operator checklist for the public demo
- [ ] `npm run signer:pubkey` on your machine, and the output in `fly.toml` `FORBIDDEN_SIGNER_PUBKEYS`.
- [ ] A fresh `WALLET_SIGNER_KEY` and `SESSION_SECRET` (DEPLOY.md step 2), backed up outside the repo.
- [ ] A separate Supabase project for the demo; `db:import` never run against it.
- [ ] The xAI key revoked (and the Snowflake password rotated) before the demo goes public.
