#!/usr/bin/env node
/**
 * Helix guard for Claude Code. Reads the hook event JSON on stdin.
 *   post-edit  (PostToolUse Edit|Write|MultiEdit): HX-CODE-DRIFT of the project's code surface vs its declared .cwl
 *   pre-mcp    (PreToolUse mcp__*): HX-AI-TOOL / HX-VALUE-DRIFT against the declared `mcp server` allowlist
 *   check      (slash command): drift report for the project in the current directory
 * Exit 0 = allowed / not opted in; exit 2 = blocked (stderr goes to Claude). Fail closed once a project opts in.
 * Opt-in: helix-guard.json in the project (or a parent dir): { "cwl": "app.cwl", "code": "generated/app", "sha256": "<optional pin of the .cwl>" }
 * Enforces only what the .cwl declares (D3). Messages name routes, tools, argument names and rules, never values.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const mode = process.argv[2];
// --json (VS Code extension): one JSON object on stdout; locations = [{file,line}] of the drifted routes.
const json = process.argv.includes('--json');
const block = (msg, locations = []) => {
  if (json) process.stdout.write(JSON.stringify({ ok: false, msg, locations }));
  else process.stderr.write(`Helix: ${msg}\n`);
  process.exit(2);
};
const pass = (out = '') => {
  if (json) process.stdout.write(JSON.stringify({ ok: true, out }));
  else if (out) console.log(out);
  process.exit(0);
};

function findConfig(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    const f = path.join(d, 'helix-guard.json');
    if (fs.existsSync(f)) return f;
    if (path.dirname(d) === d) return null;
  }
}

// Secure checkout: the repo this file sits in (run from a checkout / --plugin-dir), else HELIX_ROOT (installed copy).
async function secure(mod) {
  if (globalThis.__HELIX_BUNDLED?.[mod]) return globalThis.__HELIX_BUNDLED[mod]; // esbuild bundle (addon/vscode) preloads these
  const own = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const root = fs.existsSync(path.join(own, 'packages', 'cwl-bridge')) ? own : process.env.HELIX_ROOT;
  if (!root) throw new Error('Secure checkout not found: set HELIX_ROOT to a chrysalis-security checkout');
  return import(pathToFileURL(path.join(root, 'packages', mod)).href);
}

const input = mode === 'check' ? { cwd: process.cwd() } : JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
const cfgFile = findConfig(input.cwd || process.cwd());
if (!cfgFile) pass(); // project has not opted in: nothing is declared, nothing is enforced

try {
  const base = path.dirname(cfgFile);
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  if (!cfg.cwl) block(`${cfgFile} has no "cwl"`);
  const cwl = path.resolve(base, cfg.cwl);
  if (cfg.sha256) {
    const h = crypto.createHash('sha256').update(fs.readFileSync(cwl)).digest('hex');
    if (h !== cfg.sha256) block(`${cfg.cwl} changed since it was pinned in helix-guard.json (sha256). A person must review the declaration and re-pin it.`);
  }

  if (mode === 'post-edit' || mode === 'check') {
    if (!cfg.code) block(`${cfgFile} has no "code"`);
    const code = path.resolve(base, cfg.code);
    const edited = input.tool_input?.file_path && path.resolve(input.cwd || base, input.tool_input.file_path);
    const inside = (p) => p === code || p.startsWith(code + path.sep);
    if (mode === 'post-edit' && edited && edited !== cwl && !inside(edited)) process.exit(0); // drift only reads the code surface
    const { checkCodeDrift } = await secure('cwl-bridge/code-drift.mjs');
    const r = await checkCodeDrift(cwl, code);
    if (!r.ok) block(`HX-CODE-DRIFT ${r.hole.reason}. Revert the change or change ${cfg.cwl} with a person's review.`, r.hole.locations);
    if (mode === 'check') pass(`Helix: no drift between ${cfg.code} and ${cfg.cwl}`);
    process.exit(0);
  }

  if (mode === 'pre-mcp') {
    const m = /^mcp__(.+?)__(.+)$/.exec(input.tool_name || '');
    if (!m) process.exit(0);
    const [, server, tool] = m;
    const { seedDnaFromCwlFile } = await secure('cwl-bridge/index.mjs');
    const { scoreRequest } = await secure('dna-core/index.mjs');
    const dna = await seedDnaFromCwlFile(cwl);
    if (dna.mcp?.unresolved) block(`MCP declarations in ${cfg.cwl} could not be read; MCP calls are blocked until they can (fail closed).`);
    // Claude Code names a server mcp__<name with non [A-Za-z0-9_-] replaced by _>__<tool>
    const sv = (dna.mcp?.servers || []).find((s) => s.id.replace(/[^A-Za-z0-9_-]/g, '_') === server);
    if (!sv) process.exit(0); // server not declared in the .cwl: out of scope (D3)
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: input.tool_input ?? {} } };
    const hole = scoreRequest({ routes: dna.routes, mcp: { servers: [sv] } }, { method: 'POST', path: sv.at, host: 'default', body }).hole;
    if (hole) block(`${hole.code} ${hole.reason} (mcp server "${sv.id}" in ${cfg.cwl})`);
    process.exit(0);
  }
  block(`unknown mode ${mode}`);
} catch (e) {
  // fail closed; first line only, capped, so no source or argument text rides along
  block(`check could not run, blocked (fail closed): ${String(e?.message || e).split('\n')[0].slice(0, 200)}`);
}
