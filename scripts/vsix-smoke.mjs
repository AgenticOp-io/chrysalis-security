#!/usr/bin/env node
/** VS Code addon: validate the manifest, then build the .vsix with vsce (falls back to manifest-only if vsce is unavailable offline). Token: VSIX_SMOKE_OK */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../addon/vscode/', import.meta.url));
const assert = (c, m) => { if (!c) throw new Error(m); };
const pkg = JSON.parse(fs.readFileSync(dir + 'package.json', 'utf8'));
assert(pkg.publisher && pkg.engines?.vscode && pkg.activationEvents?.length && pkg.contributes?.commands?.length, 'manifest missing publisher/engines.vscode/activationEvents/contributes');
assert(fs.existsSync(dir + pkg.main), 'main file missing');
const cp = spawnSync(process.execPath, ['--check', dir + pkg.main]);
assert(cp.status === 0, `extension.js syntax: ${cp.stderr}`);

fs.copyFileSync(dir + '../claude-code/hooks/helix-guard.mjs', dir + 'helix-guard.mjs'); // gitignored; the guard ships in the vsix
const out = dir + `${pkg.name}-${pkg.version}.vsix`;
try {
  const r = spawnSync('npx', ['--yes', '@vscode/vsce', 'package', '--allow-missing-repository', '--skip-license', '--no-dependencies', '-o', `${pkg.name}-${pkg.version}.vsix`], { cwd: dir, encoding: 'utf8', shell: true });
  if (r.status === 0) {
    assert(fs.existsSync(out) && fs.statSync(out).size > 0, '.vsix not written');
    console.log('vsce built', out);
  } else {
    console.warn(`vsce unavailable or failed, manifest-only validation:\n${(r.stderr || r.stdout).slice(0, 400)}`);
    process.exitCode = 3;
  }
} finally { fs.rmSync(dir + 'helix-guard.mjs', { force: true }); }
if (!process.exitCode) console.log('VSIX_SMOKE_OK');


