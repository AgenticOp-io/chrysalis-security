// Helix Guard for VS Code / Cursor: runs the same helix-guard.mjs as the Claude Code addon (mode "check") on save.
// Opt-in is the project's helix-guard.json; without it the guard exits 0 and nothing is shown.
// Not done: MCP allowlist warnings. VS Code has no API to see another extension's or agent's MCP tool calls.
const vscode = require('vscode');
const path = require('path');
const { execFile } = require('child_process');

let diags;

function guardPath(cfg) {
  return cfg.get('guardPath') || path.join(__dirname, 'helix-guard.bundle.mjs'); // built by build.mjs, shipped in the vsix
}

function check(folder) {
  const cfg = vscode.workspace.getConfiguration('helix', folder.uri);
  return new Promise((resolve) => {
    execFile(cfg.get('nodePath') || 'node', [guardPath(cfg), 'check'], { cwd: folder.uri.fsPath, timeout: 30000 }, (err, stdout, stderr) => {
      resolve(err ? { ok: false, msg: (stderr || String(err.message)).replace(/^Helix: /, '').trim() } : { ok: true, out: stdout.trim() });
    });
  });
}

async function run(folder, report) {
  const r = await check(folder);
  const cfgUri = vscode.Uri.joinPath(folder.uri, 'helix-guard.json');
  diags.set(cfgUri, r.ok ? [] : [new vscode.Diagnostic(new vscode.Range(0, 0, 0, 0), r.msg, vscode.DiagnosticSeverity.Error)]);
  if (r.ok && !r.out) return; // not opted in
  if (report) (r.ok ? vscode.window.showInformationMessage(`Helix: ${r.out}`) : vscode.window.showErrorMessage(`Helix: ${r.msg}`));
}

function activate(ctx) {
  diags = vscode.languages.createDiagnosticCollection('helix');
  ctx.subscriptions.push(
    diags,
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const f = vscode.workspace.getWorkspaceFolder(doc.uri);
      if (f) run(f, false);
    }),
    vscode.commands.registerCommand('helix.checkDrift', () => {
      for (const f of vscode.workspace.workspaceFolders || []) run(f, true);
    }),
  );
  for (const f of vscode.workspace.workspaceFolders || []) run(f, false);
}

module.exports = { activate, deactivate() {} };
