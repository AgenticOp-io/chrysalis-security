# Publishing Helix Guard (VS Code / Cursor)

Nothing has been published. Every step below is for a person to run.

The extension is self-contained: `build.mjs` (esbuild) bundles the guard and the Secure bridge into `helix-guard.bundle.mjs`, which ships in the `.vsix`. Users need Node 22+ on their PATH (or set `helix.nodePath`) and nothing else. There is no `helix.root` setting.

Code surfaces: a `.cwl` file, a folder with `routes.cwl`, or a folder with `src/webir.json` (Convert projects). The WebIR build and emitter are bundled from the sibling `chrysalis-cwl` checkout at build time, so `npm run bundle` needs that checkout (the `.vsix` needs none). Limit: the guard reads only what the code surface says (see the README).

Publisher: `agenticop`. License: MIT. Bump `version` in `package.json` before each publish.

## Before publishing
From the repo root, once (needs the sibling `chrysalis-cwl` checkout for `npm install`):

```powershell
npm install
npm --prefix addon/vscode install
npm run vsix-smoke     # VSIX_SMOKE_OK
```

`vsix-smoke` builds the bundle and the `.vsix`, unzips it into a temp folder with no checkout reachable, and runs it there. It does not load the extension in an editor: install the `.vsix` in VS Code once by hand ("Extensions: Install from VSIX...") and run "Helix: Check code drift" in a project with a `helix-guard.json`.

Package a `.vsix` to publish:

```powershell
cd addon/vscode
npm run bundle
npx @vscode/vsce package --no-dependencies    # writes helix-guard-<version>.vsix
```

## VS Code Marketplace
1. Create an Azure DevOps organization at dev.azure.com (sign in with the Microsoft account that will own the publisher).
2. User settings > Personal access tokens > New token: Organization = "All accessible organizations", Scope = Marketplace > Manage. Copy it once.
3. Create the publisher `agenticop` at https://marketplace.visualstudio.com/manage.
4. Put the token in your environment (never on the command line): `$env:VSCE_PAT = "<token>"`
5. From `addon/vscode/`: `npx @vscode/vsce publish --no-dependencies` (vsce reads `VSCE_PAT`).

## Open VSX (also what Cursor uses)
Manual, once (a token is only for the first upload):
1. Sign in at https://open-vsx.org with GitHub, link an Eclipse account (Settings > Eclipse account) and sign the Eclipse Publisher Agreement.
2. Settings > Access Tokens > Generate; copy it.
3. `$env:OVSX_PAT = "<token>"` (ovsx reads it; do not pass `-p`). Never store it as a GitHub secret.
4. `npx ovsx create-namespace agenticop` (must match `publisher` exactly, including case).
5. Publish 0.1.0 by hand: `npx ovsx publish helix-guard-0.1.0.vsix`. Do this first: the registry rejects a trusted-publisher registration for an extension that does not exist yet.
6. Delete the token (open-vsx.org > Access Tokens).
7. Register the trusted publisher: open-vsx.org > Settings > Trusted Publishers > namespace `agenticop` > GitHub Actions > owner `AgenticOp-io`, repository `chrysalis-security`, workflow `publish.yml`, environment `publish`. Registrations cannot be edited; delete and recreate to change one. You must own the namespace.
8. GitHub repo > Settings > Environments > New environment `publish` > Required reviewers: add yourself (or whoever approves releases).

Cursor pulls from Open VSX, so it appears there after step 5; until then it can use "Install from VSIX".

## Releasing after setup (CI)
`.github/workflows/publish.yml` runs on tags `v*`: it checks the tag equals the `version` in `package.json`, runs `vsix-smoke` and `addon-smoke`, then waits for the `publish` environment reviewer and runs `npx ovsx publish <vsix> --trusted-publishing` (OIDC, no stored token).

```powershell
# bump version in addon/vscode/package.json, commit, merge, then:
git tag v0.1.1 ; git push origin v0.1.1
```

Optional: set a repo secret `VSCE_PAT` (Marketplace token from the section above) and the same job also publishes to the VS Code Marketplace; with no secret that step is skipped.
If `AgenticOp-io/chrysalis-cwl` is private, add a repo secret `CWL_READ_TOKEN` (read-only token for it) so the smoke job can clone the sibling.
