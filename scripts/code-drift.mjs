#!/usr/bin/env node
/** Usage: node scripts/code-drift.mjs <file.cwl> <code: webir.json | app dir | .cwl>. Exit 1 + HX-CODE-DRIFT event on drift. */
import { checkCodeDrift } from '../packages/cwl-bridge/code-drift.mjs';
import { enrichSiemHoleEvent } from '../packages/dna-core/siem-enrich.mjs';

const [cwl, code] = process.argv.slice(2);
if (!cwl || !code) { console.error('usage: code-drift <file.cwl> <code>'); process.exit(2); }
const { ok, report, hole } = await checkCodeDrift(cwl, code);
if (ok) { console.log('CODE_DRIFT_OK'); process.exit(0); }
console.log(JSON.stringify(enrichSiemHoleEvent({ at: new Date().toISOString(), kind: 'helix.hole', phase: 'code-drift', hole, severity: 'high', drift: report })));
process.exit(1);
