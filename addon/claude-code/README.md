# helix-guard: Helix for Claude Code

A Claude Code plugin that holds an AI coding agent to what a project declares in its `.cwl`. It uses the same checks Helix runs on live traffic.

| Hook | When | What it blocks |
| --- | --- | --- |
| PostToolUse `Edit\|Write\|MultiEdit` | after the agent changes a file in the project's code surface (or the `.cwl`) | HX-CODE-DRIFT: a route in code that the `.cwl` does not declare, a declared route that is gone, dropped or changed auth/CSRF/rate, changed value shapes, a model tool the `.cwl` does not allow on that route (or a raised/dropped `max`) |
| PreToolUse `mcp__*` | before the agent calls an MCP tool on a server the `.cwl` declares with `mcp server` | HX-AI-TOOL: a tool or argument the server does not declare. HX-VALUE-DRIFT: an argument outside its declared shape |
| `/helix-drift` | on demand | the same drift check, as a report |

Exit 2 blocks. For PreToolUse the call does not run. For PostToolUse the edit has already been written, so Claude gets the reason and is told to revert it.

## Turning it on for a project

Put `helix-guard.json` in the project root (the hook looks in the session's working directory and its parents):

```json
{ "cwl": "app.cwl", "code": "generated/app", "sha256": "<sha256 of app.cwl>" }
```

- `cwl`: the declared app, relative to this file.
- `code`: the code surface `cwl drift` reads. This is a Convert-emitted app dir (its `src/webir.json`), a dir with a `routes.cwl`, a WebIR JSON file, or a `.cwl`.
- `sha256` (optional, recommended): a pin of the `.cwl`. If anything changes the declaration (including the agent), every check fails until a person reviews it and re-pins it. Without a pin, an agent can widen the allowlist by editing the `.cwl`. Get the value with `node -e "console.log(require('crypto').createHash('sha256').update(require('fs').readFileSync('app.cwl')).digest('hex'))"`.

If there is no `helix-guard.json`, the plugin does nothing. Nothing is learned or guessed (D3). It only enforces what the `.cwl` declares, and an MCP server that the `.cwl` does not name is left alone.

## Fail closed

Once a project opts in, any check that cannot run blocks. Examples: a missing `.cwl`, a CWL module that cannot be resolved, MCP declarations that cannot be read, or no Secure checkout. Messages name routes, tools, argument names and rules. They never contain argument values or source text.

## Requirements

- Node 22+.
- A chrysalis-security checkout with `npm install` done. It needs `@agenticop-io/cwl` and the chrysalis-cwl pillar. The hook loads Secure's own code (`packages/cwl-bridge`, `packages/dna-core`) and adds no dependencies. Run from a checkout (`--plugin-dir`), it uses the checkout it sits in. When installed from a marketplace, Claude Code copies only this folder, so set `HELIX_ROOT` to the checkout.

## Limits

- Drift sees only what the code surface says: the emitted `src/webir.json` or a `routes.cwl`. A route an agent hand-adds to `src/index.ts` without changing `webir.json` is not seen. Lifting TS/JS source into a CWL module is a CWL pillar request (see `docs/pillar-sync/OUTBOX.md`).
- AI-tool drift on a Convert app needs a Convert that lowers `ai.call` into WebIR (Convert `ebee2db2` or later).
- PostToolUse cannot undo a write. It reports the drift and Claude is asked to revert it.

Test: `npm run addon-smoke` (`ADDON_SMOKE_OK`). Publishing: [PUBLISHING.md](./PUBLISHING.md).
