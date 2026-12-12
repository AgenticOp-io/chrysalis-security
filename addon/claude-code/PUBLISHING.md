# Installing and publishing helix-guard

Nothing has been published. Every step below is for a person to run.

Check the plugin first, from the chrysalis-security root:

```powershell
npm run addon-smoke                       # ADDON_SMOKE_OK
claude plugin validate addon/claude-code  # "Validation passed"
```

## 1. Use it locally

**For one session, from a checkout.** The hook then uses the Secure code it sits next to, and no `HELIX_ROOT` is needed:

```powershell
claude --plugin-dir C:\path\to\chrysalis-security\addon\claude-code
```

**Every session.** Set `CLAUDE_CODE_PLUGIN_DIRS` to the same folder in your user environment. Or install it from a local marketplace (section 3) by giving its folder path instead of `owner/repo`.

Then add `helix-guard.json` to the project you want guarded (see [README.md](./README.md)). Run `/helix-drift` once to see that it reads your `.cwl`.

## 2. Publish to the organization (claude.ai)

Claude Code has a `PublishPlugin` tool. It uploads a plugin folder to the claude.ai organization. The upload does not reach members right away: an org admin reviews and approves it first.

1. In a Claude Code session in this repo, ask: "publish addon/claude-code to the org with PublishPlugin". Check what it shows before you confirm.
2. Before you submit, fix what the directory refuses:
   - **License.** `claude plugin validate` reports `LICENSE_MISSING`. Add a `LICENSE` to `addon/claude-code/` (or the repo root), or set `"license": "<SPDX id>"` in `.claude-plugin/plugin.json`. You choose the license.
   - **Icon (warning).** Add `.claude-plugin/icon.png`, a square image 512 to 2048 px. The first upload fixes the listing icon, so add it before then.
3. An org admin approves it in the claude.ai admin console. Members then get it from the org plugin list.
4. Members who install it this way get a copy of this folder only. They need a chrysalis-security checkout with `npm install` done, and `HELIX_ROOT` set to it. Without that, the hook blocks every guarded action (fail closed).

## 3. Publish through a git marketplace (AgenticOp-io)

A marketplace is a git repo with `.claude-plugin/marketplace.json`. It can be this repo or a separate `AgenticOp-io/claude-plugins` repo.

**This repo as the marketplace.** Add `.claude-plugin/marketplace.json` at the chrysalis-security root:

```json
{
  "name": "agenticop",
  "owner": { "name": "AgenticOp-io" },
  "plugins": [
    {
      "name": "helix-guard",
      "source": "./addon/claude-code",
      "description": "Block agent edits that drift from the declared .cwl and MCP calls outside its allowlist"
    }
  ]
}
```

**A separate marketplace repo.** Copy `addon/claude-code/` into the repo, either at its root with `"source": "./"` or in a subfolder with `"source": "./helix-guard"`. The copy does not include Secure's code, so `HELIX_ROOT` is required either way.

Users then run (in a Claude Code session, answering `y` to add the marketplace and then picking a scope):

```text
/plugin install helix-guard --marketplace AgenticOp-io/chrysalis-security
```

chrysalis-security is private, so only people with read access to the repo can add it. The `HELIX_ROOT` requirement from section 2 applies here as well.

To ship a change, raise `version` in `.claude-plugin/plugin.json`, push to `main` (a person does that; agents push only `candidate/*`), and users run `/plugin marketplace update agenticop`.
