/**
 * HX-CODE-DRIFT: compare an emitted/deployed app surface to its declared .cwl using the CWL pillar's own
 * `cwl drift` (RFC-0051). Helix does not fork the comparison; it runs the CWL CLI and turns a drift report into a hole.
 */
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveCwlRoot } from './index.mjs';

/** @returns {{ok:boolean, report:object, hole?:object}} */
export function checkCodeDrift(cwlFile, codePath, { cwlRoot } = {}) {
  const cli = path.join(resolveCwlRoot(cwlRoot), 'scripts', 'cwl-cli.mjs');
  const r = spawnSync(process.execPath, [cli, 'drift', path.resolve(cwlFile), path.resolve(codePath)], { encoding: 'utf8', maxBuffer: 32 << 20 });
  let report;
  try { report = JSON.parse(r.stdout); } catch { throw new Error(`cwl drift failed: ${(r.stderr || r.stdout || '').trim().slice(0, 500)}`); }
  if (report.ok) return { ok: true, report };
  const parts = [
    report.addedRoutes?.length && `${report.addedRoutes.length} undeclared route(s): ${report.addedRoutes.join(', ')}`,
    report.missingRoutes?.length && `${report.missingRoutes.length} declared route(s) missing`,
    ['auth', 'csrf', 'rate', 'valueShapes'].map((k) => report[k]?.length && `${k}: ${report[k].length}`).filter(Boolean).join(', '),
  ].filter(Boolean);
  return { ok: false, report, hole: { code: 'HX-CODE-DRIFT', reason: `code differs from declared .cwl — ${parts.join('; ')}` } };
}
