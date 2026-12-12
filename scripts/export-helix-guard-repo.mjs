#!/usr/bin/env node
/**
 * Usage: node scripts/export-helix-guard-repo.mjs <target-dir>
 * Lays addon/claude-code out as a standalone repo (AgenticOp-io/helix-guard): the plugin at the repo root
 * (marketplace source "./"), .claude-plugin/{plugin,marketplace}.json, LICENSE, README with the install line.
 * The target must be missing or empty. Nothing is pushed.
 */
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const target = process.argv[2] && resolve(process.argv[2]);
if (!target) { console.error('usage: export-helix-guard-repo.mjs <target-dir>'); process.exit(2); }
if (fs.existsSync(target) && fs.readdirSync(target).length) { console.error(`${target} is not empty`); process.exit(2); }
const src = fileURLToPath(new URL('../addon/claude-code/', import.meta.url));

fs.cpSync(src, target, { recursive: true });
fs.rmSync(join(target, 'PUBLISHING.md')); // describes the monorepo, not this repo
const mp = JSON.parse(fs.readFileSync(join(target, '.claude-plugin/marketplace.json'), 'utf8'));
const pl = JSON.parse(fs.readFileSync(join(target, '.claude-plugin/plugin.json'), 'utf8'));
const entry = mp.plugins?.[0];
if (entry?.name !== pl.name || entry.source !== './') throw new Error('marketplace.json must list the plugin with source "./"');
for (const f of ['hooks/hooks.json', 'LICENSE']) if (!fs.existsSync(join(target, f))) throw new Error(`${f} missing in export`);

const readme = fs.readFileSync(join(target, 'README.md'), 'utf8');
fs.writeFileSync(join(target, 'README.md'), `# helix-guard

\`\`\`text
/plugin marketplace add AgenticOp-io/helix-guard
/plugin install helix-guard@agenticop
\`\`\`

The hooks import Helix (chrysalis-security) code: set \`HELIX_ROOT\` to a checkout of it with \`npm install\` done. Without it the hooks block guarded actions (fail closed).

${readme.replace(/^# .*\n+/, '')}`);
console.log(`exported helix-guard to ${target}`);
