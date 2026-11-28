# Plan: declared auth / CSRF into real blocks (AI attack-surface step 2)

**Status:** plan only, 2026-11-27. No code. Parent: `AI-ATTACK-SURFACE-PLAN.md` step 2.

## Today
`packages/cwl-bridge/index.mjs` reads CWL-declared cookies into bridge annotations (`cwl_csrf_cookies`, `cwl_auth_require_cookies`) and, at cutover, writes **notes** (`csrf_notes`, `auth_require_notes`). `scoreRequest` never sees them, so nothing is blocked.

## Design
1. **Overlay, not DNA.** Like `buildCookiePurposeMap`, add `buildRequestGuardMap(seed)` → `{ routes: [{ method, path_template, host, csrf: [names], auth: [names] }] }`. Names only, never values. Not part of `app-dna-v1`. Absent overlay = today's behaviour (D5).
2. **Enforcement in `scoreRequest`**, after route match and before value checks, via an optional `req.cookieNames` (names parsed from the `Cookie` header by the proxy; the proxy must not pass values in).
   - `auth` declared: any method, none of the declared cookies present → `HX-AUTH-MISSING`.
   - `csrf` declared: POST/PUT/PATCH/DELETE only, declared cookie absent → `HX-CSRF-MISSING`.
   - Presence only. Helix does not validate a token or session; the app still does. This blocks the cheap unauthenticated probe and cross-site forms that lack the cookie.
3. **Same-site check (optional second half):** if the route declares a CSRF cookie, also require `Origin`/`Sec-Fetch-Site` to be same-origin or absent on state-changing requests. Decide with CWL whether that is a declared fact (RFC needed) or Helix policy; do not invent it silently.
4. **Rollout:** `HELIX_REQUEST_GUARD=shadow|enforce` (default off), reusing the shadow/enforce path and SIEM enrichment (`shape_drift` family or new `missing_credential` family). Default-on only after a soak shows zero false blocks on the live app.
5. **Holes:** reasons name the route and cookie name only.

## Tests (per step)
`request-guard-smoke.mjs`: allow with cookie; block without (each method class); GET with only csrf declared passes; no overlay = unchanged; header value never in hole/SIEM. Add rows to `LOGGING.md`, `CWL-BRIDGE.md`, `SEVERITY.md`.

## Open questions
- Does the proxy already parse `Cookie`? (Check `helix-proxy/index.mjs` before adding `cookieNames`.)
- Multi-cookie declarations: any-of (proposed) vs all-of.
- Same-site header check: declared by CWL or Helix-only policy.
