# Secure plan — AI attack surface (from CWL `ai-attack-surface-plan`)

**Status:** plan only, 2026-11-27. No code. Owner: Secure. Language contract: `chrysalis-cwl` RFC 0046 (draft), 0047/0048 (not yet written).

## Today (grounded in `packages/dna-core/index.mjs` `scoreRequest`)

Helix checks route identity, query **names** (`HX-QUERY-SCHEMA-DRIFT`) and JSON request **keys** (`HX-REQUEST-SCHEMA-DRIFT`). It never looks at **values**. A machine-generated payload inside allowed names passes.

## Step 1 — `HX-VALUE-DRIFT` (needs CWL RFC 0046 shipped)

- Source of truth: shapes **declared** in CWL (`string(max,pattern)`, `int(min,max)`, `enum`, `required`). Seeded into DNA via `@agenticop-io/cwl/dna-seed` as an optional `value_shapes` on a route. Never learned from traffic (D3 intact).
- Enforce in `scoreRequest` after the key checks: for each declared field, validate query and JSON body values. Absent shape = no check (backward compatible). Violation → `{ allow:false, hole:{ code:'HX-VALUE-DRIFT', reason } }`.
- **Hole reason records the field name and the failed rule only, never the value** (same rule as `HX-COOKIE-PURPOSE`).
- Regex: anchored, length-capped input first, then match. Reject patterns CWL flags as unsafe; add a time/size guard so a hostile pattern or value cannot ReDoS the proxy.
- Add to `TRIAGE_*` sets (line ~1535) as a schema-drift class; add severity row in `SEVERITY.md`.
- Prove: new `value-drift-smoke.mjs` (allow in-shape, block out-of-shape, block missing required, pass when no shape); wire into `npm test`.

## Step 2 — turn declared auth / CSRF into blocks

Today `cwl-bridge` emits **notes** (`csrf_notes`, `auth_require_notes`) at cutover only. Plan: when DNA carries `cwl_csrf_cookies` / `cwl_auth_require_cookies`, `scoreRequest` blocks a state-changing request (POST/PUT/PATCH/DELETE) lacking the declared cookie (`HX-AUTH-MISSING`, `HX-CSRF-MISSING`). Names only; never read or store token values. Opt-in by overlay first (like `HELIX_DNA_BIND`), default-on after soak.

## Step 3 — declared rate limits (**blocked on D3 — David**)

CWL already declares `rate.limit`. Enforcing a **declared** limit is not behaviour learning, but D3 ("no behaviour/rate analytics") is David's to interpret. **Do not build until confirmed.** If approved: fixed counters keyed by declared route only, no per-user profiling.

## Step 4 — AI routes + MCP (needs CWL RFC 0047/0048)

Allowlist of tool calls on `ai`-effect routes; response check for fields marked no-leak; the same route allowlist applied to MCP JSON-RPC methods with parameter shapes from Step 1. Plan after the RFCs exist.

## Order and exit

1 → 2 → (3 if D3 yes) → 4. Each step lands with its own smoke and a `docs/CWL-BRIDGE.md` row. Traffic DNA stays the default out-of-box path (D5).
