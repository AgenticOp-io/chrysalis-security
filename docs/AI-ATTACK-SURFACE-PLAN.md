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

## Step 4a — HX-AI-TOOL / HX-AI-LEAK (plan from RFC 0047; 2026-11-28)

**Status:** **implemented 2026-11-28** on `candidate/secure-ai-call-checks` (`scripts/ai-call-smoke.mjs` -> `AI_CALL_SMOKE_OK`). Seeds from the parsed CWL module's `route.ai` (the same object Convert lowers to WebIR `ai.call`), so it did not need to wait on Convert. Response-side only; tool calls are read from three fixed wire shapes (OpenAI `tool_calls`, Anthropic `tool_use`, MCP `tools/call`); `max` is per response. Original plan: CWL parses `route.ai` = `{ model, untrusted[], tools[{name,max?}], noleak[] }`. Enforcement is **blocked until Convert lands WebIR `ai.call`** (RFC 0047: "WebIR ai.call and Helix mappings not started"). No Helix enforcement code until then.

- **Seed (small, do first):** `cwl-bridge` copies `route.ai` onto the matching DNA route as `ai`, verbatim, like `attachValueShapes`. Fail closed on a malformed `ai` object. Parser holes `ai-malformed` / `ai-untrusted-unbound:*` mean the route is not enforceable and must show as a cutover note.
- **HX-AI-TOOL:** observed tool call not in `tools[].name`, or over `max` per request. Helix only sees HTTP, so this applies to MCP/JSON-RPC `tools/call` bodies (RFC 0048) or a declared response field carrying tool calls. **Open question for CWL:** how a tool call is observable at the proxy. Reason records the tool name only, never arguments.
- **HX-AI-LEAK:** a `noleak` field present in the response body. Reason records the field name only, never the value. Needs JSON response inspection under the body limit; check against `response-surface-smoke`.
- **untrusted:** already covered by HX-VALUE-DRIFT shapes on those bindings; tighten there, no new code.
- **Land with:** `ai-smoke.mjs`, `SEVERITY.md` rows, TRIAGE sets, a `docs/CWL-BRIDGE.md` row.

## Order and exit

1 → 2 → (3 if D3 yes) → 4. Each step lands with its own smoke and a `docs/CWL-BRIDGE.md` row. Traffic DNA stays the default out-of-box path (D5).
