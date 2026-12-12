#!/usr/bin/env node
/** HX-CODE-DRIFT against CWL gold 100: clean code passes, drifted code is flagged. Token: CODE_DRIFT_SMOKE_OK */
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkCodeDrift } from '../packages/cwl-bridge/code-drift.mjs';
import { resolveCwlRoot } from '../packages/cwl-bridge/index.mjs';

const assert = (c, m) => { if (!c) throw new Error(m); };
const g = join(resolveCwlRoot(), 'fixtures/language-gold/100-drift');
const decl = join(g, 'routes.cwl');

const clean = await checkCodeDrift(decl, join(g, 'clean'));
assert(clean.ok, `clean flagged: ${JSON.stringify(clean.report)}`);

const bad = await checkCodeDrift(decl, join(g, 'drifted'));
assert(!bad.ok && bad.hole.code === 'HX-CODE-DRIFT', 'drifted not flagged');
assert(bad.report.addedRoutes.some((k) => k.includes('/debug')), 'hidden /debug route not reported');
assert(bad.report.auth.length > 0, 'auth drift not reported');

const cli = (code) => spawnSync(process.execPath, [fileURLToPath(new URL('./code-drift.mjs', import.meta.url)), decl, code], { encoding: 'utf8' });
assert(cli(join(g, 'clean')).status === 0, 'cli clean exit');
const c = cli(join(g, 'drifted'));
assert(c.status === 1 && JSON.parse(c.stdout).taxonomy.hole_code === 'HX-CODE-DRIFT', 'cli drifted exit/event');
console.log('CODE_DRIFT_SMOKE_OK');
