# Publishing Helix Guard (VS Code / Cursor)

Nothing has been published. Every step below is for a person to run.

The extension is self-contained: `build.mjs` (esbuild) bundles the guard and the Secure bridge into `helix-guard.bundle.mjs`, which ships in the `.vsix`. Users need Node 22+ on their PATH (or set `helix.nodePath`) and nothing else. There is no `helix.root` setting.

Limit: the bundle checks code surfaces that are a `.cwl` file or a folder with `routes.cwl`. A `src/webir.json` surface needs the CWL pillar's WebIR build and is not bundled.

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
1. Sign in at https://open-vsx.org with GitHub, then link an Eclipse account (Settings > Eclipse account) and sign the Eclipse Publisher Agreement.
2. Settings > Access Tokens > Generate; copy it.
3. `$env:OVSX_PAT = "<token>"` (ovsx reads it; do not pass `-p`).
4. Once: `npx ovsx create-namespace agenticop` (the namespace must match `publisher`).
5. `npx ovsx publish helix-guard-<version>.vsix`
6. Cursor pulls from Open VSX, so it appears there after step 5; until then it can use "Install from VSIX".
