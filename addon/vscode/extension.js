// Helix Guard for VS Code / Cursor: runs the same helix-guard.mjs as the Claude Code addon (mode "check --json") on save.
// It reports only: the file is already saved when the check runs, nothing is blocked or reverted.
// Opt-in is the project's helix-guard.json; without it the guard reports nothing.
// Not done: MCP allowlist warnings. VS Code has no API to see another extension's or agent's MCP tool calls.
const vscode = require('vscode');
const path = require('path');
const { execFile } = require('child_process');

let diags;
const shown = new Map(); // folder -> Uris that hold diagnostics from its last run

function guardPath(cfg) {
  return cfg.get('guardPath') || path.join(__dirname, 'helix-guard.bundle.mjs'); // built by build.mjs, shipped in the vsix
}

function check(folder) {
  const cfg = vscode.workspace.getConfiguration('helix', folder.uri);
  return new Promise((resolve) => {
    execFile(cfg.get('nodePath') || 'node', [guardPath(cfg), 'check', '--json'], { cwd: folder.uri.fsPath, timeout: 30000 }, (err, stdout, stderr) => {
      let j = null;
      try { j = JSON.parse(stdout); } catch { /* not the guard's JSON: fall through to stderr */ }
      if (j) return resolve(j.ok ? { ok: true, out: j.out } : { ok: false, msg: j.msg, locations: j.locations || [] });
      resolve(err ? { ok: false, msg: (stderr || String(err.message)).replace(/^Helix: /, '').trim(), locations: [] } : { ok: true, out: '' });
    });
  });
}

async function run(folder, report) {
  const r = await check(folder);
  const cfgFile = path.join(folder.uri.fsPath, 'helix-guard.json');
  // Drift goes on the drifted route's line in the code; config errors stay on helix-guard.json line 1.
  const byFile = new Map();
  if (!r.ok) for (const l of r.locations?.length ? r.locations : [{ file: cfgFile, line: 1 }]) {
    const d = new vscode.Diagnostic(new vscode.Range(l.line - 1, 0, l.line - 1, Number.MAX_SAFE_INTEGER), r.msg, vscode.DiagnosticSeverity.Error);
    d.source = 'Helix';
    byFile.set(l.file, [...(byFile.get(l.file) || []), d]);
  }
  const key = folder.uri.toString();
  for (const u of shown.get(key) || []) diags.delete(u);
  shown.set(key, [...byFile].map(([file, list]) => { const u = vscode.Uri.file(file); diags.set(u, list); return u; }));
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
