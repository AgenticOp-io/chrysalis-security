#!/usr/bin/env node
/**
 * VS Code addon: bundle the guard with esbuild, package the .vsix with vsce, unzip it into a temp dir with no
 * chrysalis-security / chrysalis-cwl checkout reachable, and run the packaged bundle there. Token: VSIX_SMOKE_OK
 * Not covered: loading the extension inside a real VS Code / Cursor window (needs the editor; do that by hand).
 */
import fs from 'node:fs';
import os from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../addon/vscode/', import.meta.url));
const repo = resolve(dir, '../..');
const assert = (c, m) => { if (!c) throw new Error(m); };
const sh = (cmd, args, opts) => spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32', ...opts });
const pkg = JSON.parse(fs.readFileSync(dir + 'package.json', 'utf8'));
assert(pkg.publisher === 'agenticop' && pkg.license === 'MIT' && pkg.repository?.url && pkg.engines?.vscode && pkg.activationEvents?.length && pkg.contributes?.commands?.length, 'manifest incomplete');
assert(!pkg.contributes.configuration.properties['helix.root'], 'helix.root must be gone');
assert(fs.existsSync(dir + 'LICENSE'), 'LICENSE missing');
assert(spawnSync(process.execPath, ['--check', dir + pkg.main]).status === 0, 'extension.js syntax');

let r = sh('node', ['build.mjs'], { cwd: dir });
assert(r.status === 0, `bundle failed: ${r.stderr}`);
const vsix = `${pkg.name}-${pkg.version}.vsix`;
r = sh('npx', ['--yes', '@vscode/vsce', 'package', '--no-dependencies', '-o', vsix], { cwd: dir });
assert(r.status === 0 && fs.existsSync(dir + vsix), `vsce package failed (offline?): ${(r.stderr || r.stdout).slice(0, 400)}`);

const work = fs.mkdtempSync(join(os.tmpdir(), 'helix-vsix-'));
assert(!work.startsWith(repo + sep), 'temp dir must be outside the repo');
try {
  const ext = join(work, 'ext');
  fs.mkdirSync(ext);
  // .vsix is a zip: Windows ships bsdtar (reads zip); elsewhere use unzip
  r = process.platform === 'win32'
    ? spawnSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', vsix, '-C', relative(dir, ext).split(sep).join('/')], { cwd: dir, encoding: 'utf8' })
    : spawnSync('unzip', ['-q', join(dir, vsix), '-d', ext], { encoding: 'utf8' });
  assert(r.status === 0, `unzip failed: ${r.stderr}`);
  const base = join(ext, 'extension');
  const files = fs.readdirSync(base).sort();
  for (const f of ['extension.js', 'package.json', 'LICENSE.txt', 'helix-guard.bundle.mjs']) assert(files.includes(f), `${f} not in .vsix: ${files}`);
  assert(!files.includes('helix-guard.mjs') && !files.includes('node_modules'), `unexpected files in .vsix: ${files}`);

  // A project the packaged bundle must read, with nothing of this repo on any path it can reach.
  const proj = join(work, 'proj');
  fs.mkdirSync(join(proj, 'code'), { recursive: true });
  const src = fs.readFileSync(join(repo, 'fixtures/attack-corpus/app.cwl'), 'utf8');
  fs.writeFileSync(join(proj, 'app.cwl'), src);
  fs.writeFileSync(join(proj, 'helix-guard.json'), JSON.stringify({ cwl: 'app.cwl', code: 'code' }));
  const env = { ...process.env }; delete env.HELIX_ROOT; delete env.CHRYSALIS_CWL_ROOT;
  const run = (mode, input, ...extra) => spawnSync(process.execPath, [join(base, 'helix-guard.bundle.mjs'), mode, ...extra], { cwd: proj, env, input, encoding: 'utf8' });

  fs.writeFileSync(join(proj, 'code', 'routes.cwl'), src);
  r = run('check', '');
  assert(r.status === 0 && /no drift/.test(r.stdout), `clean project failed from the packaged bundle: ${r.status} ${r.stderr}`);
  fs.writeFileSync(join(proj, 'code', 'routes.cwl'), `${src}\n@route GET "/debug"\nhandler debug {\n  effects: none;\n  return { ok: true };\n}\n`);
  r = run('check', '');
  assert(r.status === 2 && /HX-CODE-DRIFT/.test(r.stderr) && r.stderr.includes('GET /debug'), `drift not flagged: ${r.status} ${r.stderr}`);
  const mcp = (tool, args) => JSON.stringify({ cwd: proj, tool_name: `mcp__orders__${tool}`, tool_input: args });
  r = run('pre-mcp', mcp('lookup_order', { order_id: 'A1' }));
  assert(r.status === 0, `declared mcp tool blocked: ${r.stderr}`);
  r = run('pre-mcp', mcp('delete_all', {}));
  assert(r.status === 2 && /HX-AI-TOOL/.test(r.stderr), `undeclared mcp tool not blocked: ${r.status} ${r.stderr}`);

  // Convert project (src/webir.json): the bundle must emit WebIR itself. JSON mode for the extension.
  fs.rmSync(join(proj, 'code'), { recursive: true, force: true });
  fs.mkdirSync(join(proj, 'gen', 'src'), { recursive: true });
  fs.writeFileSync(join(proj, 'helix-guard.json'), JSON.stringify({ cwl: 'app.cwl', code: 'gen' }));
  const snap = join(repo, 'fixtures/attack-corpus/webir/src/webir.json');
  fs.copyFileSync(snap, join(proj, 'gen', 'src', 'webir.json'));
  r = run('check', '', '--json');
  assert(r.status === 0 && JSON.parse(r.stdout).ok === true, `webir project failed from the packaged bundle: ${r.status} ${r.stdout} ${r.stderr}`);
  const wj = JSON.parse(fs.readFileSync(snap, 'utf8'));
  for (const n of wj.nodes) if (n.op === 'route' && n.attrs.path === '/search') n.attrs.path = '/search2';
  fs.writeFileSync(join(proj, 'gen', 'src', 'webir.json'), JSON.stringify(wj));
  r = run('check', '', '--json');
  const out = JSON.parse(r.stdout);
  const line = src.split(/\r?\n/).findIndex((l) => l.includes('@route GET "/search"')) + 1;
  const at = out.locations.find((l) => l.route === 'GET /search');
  assert(r.status === 2 && out.ok === false && /GET \/search2/.test(out.msg), `webir drift not flagged: ${r.status} ${r.stdout}`);
  assert(at && at.file === join(proj, 'app.cwl') && at.line === line, `drifted route not located on its line: ${JSON.stringify(out.locations)} expected line ${line}`);
  console.log(`vsix ${vsix}: ${files.join(', ')}; bundle ran from ${base}`);
} finally { fs.rmSync(work, { recursive: true, force: true }); fs.rmSync(dir + vsix, { force: true }); }
console.log('VSIX_SMOKE_OK');
