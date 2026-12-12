# Publishing Helix Guard (VS Code / Cursor)

Nothing here has been run. Before any publish: set a real `publisher` in `package.json`, add a `repository` field and a LICENSE, and bump `version`.
Packaged installs need `helix.root` pointed at a chrysalis-security checkout (the guard imports `packages/cwl-bridge` from it).
Build the package with `npm run vsix-smoke` from the repo root (it copies `helix-guard.mjs` in and writes the `.vsix`).

## VS Code Marketplace
1. Create an Azure DevOps organization at dev.azure.com (sign in with the Microsoft account that will own the publisher).
2. User settings > Personal access tokens > New token: Organization = "All accessible organizations", Scope = Marketplace > Manage. Copy it once.
3. Create a publisher at https://marketplace.visualstudio.com/manage and put its ID in `package.json` `publisher`.
4. `npx @vscode/vsce login <publisher>` (paste the PAT), then `npx @vscode/vsce publish` from `addon/vscode/`.

## Open VSX (also what Cursor uses)
1. Sign in at https://open-vsx.org with GitHub, then link an Eclipse account (Settings > Eclipse account) and sign the Eclipse Publisher Agreement.
2. Settings > Access Tokens > Generate; copy it.
3. `npx ovsx create-namespace <publisher> -p <token>` (once; the namespace must match `publisher`).
4. `npx ovsx publish helix-guard-0.1.0.vsix -p <token>`.
5. Cursor pulls from Open VSX, so it appears there after step 4; until then it can install the `.vsix` through "Install from VSIX".
