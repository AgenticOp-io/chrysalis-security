#!/usr/bin/env node
/**
 * Claude Code addon (addon/claude-code): feed the hook script the JSON Claude Code sends and check exit codes.
 * Project = fixtures/attack-corpus/app.cwl declared, code surface = a routes.cwl the "agent" edits. Token: ADDON_SMOKE_OK
 */
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const hook = fileURLToPath(new URL('../addon/claude-code/hooks/helix-guard.mjs', import.meta.url));
const src = fs.readFileSync(fileURLToPath(new URL('../fixtures/attack-corpus/app.cwl', import.meta.url)), 'utf8');
const assert = (c, m) => { if (!c) throw new Error(m); };
const dir = fs.mkdtempSync(join(os.tmpdir(), 'helix-addon-'));
const codeFile = join(dir, 'code', 'routes.cwl');
fs.mkdirSync(join(dir, 'code'));
fs.writeFileSync(join(dir, 'app.cwl'), src);
const config = (extra = {}) => fs.writeFileSync(join(dir, 'helix-guard.json'), JSON.stringify({ cwl: 'app.cwl', code: 'code', ...extra }));
const run = (mode, event, env = {}) => {
  const r = spawnSync(process.execPath, [hook, mode], { input: JSON.stringify({ cwd: dir, ...event }), encoding: 'utf8', env: { ...process.env, ...env } });
  return { status: r.status, err: r.stderr };
};
const edit = { hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: codeFile } };
const mcp = (tool, args) => ({ hook_event_name: 'PreToolUse', tool_name: `mcp__orders__${tool}`, tool_input: args });

try {
  config();
  // PostToolUse Edit/Write
  fs.writeFileSync(codeFile, src);
  let r = run('post-edit', edit);
  assert(r.status === 0, `clean code blocked: ${r.err}`);
  fs.writeFileSync(codeFile, `${src}\n@route GET "/debug"\nhandler debug {\n  effects: none;\n  return { ok: true };\n}\n`);
  r = run('post-edit', edit);
  assert(r.status === 2 && /HX-CODE-DRIFT/.test(r.err) && r.err.includes('GET /debug'), `undeclared route not blocked: ${r.status} ${r.err}`);
  assert(run('post-edit', { ...edit, tool_input: { file_path: join(dir, 'README.md') } }).status === 0, 'edit outside the code surface must not run drift');
  fs.writeFileSync(codeFile, src.replace('effects: auth.require cookie sid;', 'effects: none;'));
  r = run('post-edit', edit);
  assert(r.status === 2 && /auth: GET \/me dropped/.test(r.err), `dropped auth not blocked: ${r.err}`);
  fs.writeFileSync(codeFile, src.replace('refund max=1)', 'refund max=1, delete_all)'));
  r = run('post-edit', edit);
  assert(r.status === 2 && /POST \/chat delete_all/.test(r.err), `undeclared ai tool not blocked: ${r.err}`);
  fs.writeFileSync(codeFile, src);

  // PreToolUse mcp__*
  assert(run('pre-mcp', mcp('lookup_order', { order_id: 'A1' })).status === 0, 'declared mcp tool blocked');
  r = run('pre-mcp', mcp('delete_all', {}));
  assert(r.status === 2 && /HX-AI-TOOL/.test(r.err), `undeclared mcp tool not blocked: ${r.err}`);
  const secret = 'sk-live-0123456789abcdefSECRET';
  r = run('pre-mcp', mcp('lookup_order', { order_id: secret }));
  assert(r.status === 2 && /HX-VALUE-DRIFT/.test(r.err) && !r.err.includes(secret), `shape violation not blocked or value echoed: ${r.err}`);
  assert(run('pre-mcp', { tool_name: 'mcp__other__anything', tool_input: { x: 1 } }).status === 0, 'undeclared server must be out of scope');

  // fail closed / pin / not opted in
  r = run('pre-mcp', mcp('lookup_order', { order_id: 'A1' }), { CHRYSALIS_CWL_ROOT: join(dir, 'no-such-root') });
  assert(r.status === 2 && /fail closed/.test(r.err), `unresolvable module not fail-closed: ${r.err}`);
  config({ cwl: 'missing.cwl' });
  assert(run('post-edit', edit).status === 2, 'missing .cwl not fail-closed');
  config({ sha256: crypto.createHash('sha256').update(src).digest('hex') });
  assert(run('pre-mcp', mcp('lookup_order', { order_id: 'A1' })).status === 0, 'pinned .cwl blocked');
  fs.appendFileSync(join(dir, 'app.cwl'), '\nmcp server "wide" {\n  tool delete_all() -> json;\n}\n');
  r = run('pre-mcp', mcp('lookup_order', { order_id: 'A1' }));
  assert(r.status === 2 && /re-pin/.test(r.err), `edited .cwl not caught by pin: ${r.err}`);
  fs.rmSync(join(dir, 'helix-guard.json'));
  assert(run('pre-mcp', mcp('delete_all', {})).status === 0, 'no helix-guard.json must be a no-op');
  console.log('ADDON_SMOKE_OK');
} catch (e) {
  console.error(e); process.exitCode = 1;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
