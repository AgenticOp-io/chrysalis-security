/**
 * HX-CODE-DRIFT: compare an emitted/deployed app surface to its declared .cwl using the CWL pillar's own
 * `cwl drift` (RFC-0051). Helix does not fork the comparison; it runs the CWL CLI and turns a drift report into a hole.
 * `cwl drift` does not compare `ai` (RFC 0047) yet, so Helix adds one check from its own seeded facts: a model tool in
 * code that the .cwl does not allow (or a dropped/raised `max`). Requested from CWL in docs/pillar-sync/OUTBOX.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCwlModule } from '@agenticop-io/cwl/parser';
import { canonicalizeCwlModule } from '@agenticop-io/cwl/print';
import { cwlDrift } from '@agenticop-io/cwl/drift';
import { resolveCwlRoot, resolveCwlModuleForPath } from './index.mjs';

const keyOf = (method, p) => `${String(method || 'GET').toUpperCase()} ${String(p).replace(/:[^/]+|\{[^}]+\}/g, ':')}`;

/** route key -> [{name, max?}] for every route with a declared/lowered `ai` call. */
async function aiToolsOf(file, cwlRoot) {
  const out = new Map();
  if (file.endsWith('.json')) {
    const nodes = JSON.parse(fs.readFileSync(file, 'utf8')).nodes || [];
    const at = (n) => n.origin && `${n.origin.file}:${n.origin.line}`;
    const calls = new Map(nodes.filter((n) => n.op === 'ai.call').map((n) => [at(n), n.attrs]));
    for (const n of nodes) {
      const a = n.op === 'route' && calls.get(at(n));
      if (a) out.set(keyOf(n.attrs.method, n.attrs.path), a.tools || []);
    }
    return out;
  }
  const mod = await resolveCwlModuleForPath(file, { cwlRoot });
  for (const r of mod?.routes || []) if (r.ai) out.set(keyOf(r.method, r.path), r.ai.tools || []);
  return out;
}

/** route key -> {file, line}: WebIR route origin, or the `@route` line of a .cwl. Missing keys are not guessed. */
function routeLocations(file) {
  const out = new Map();
  if (file.endsWith('.json')) {
    for (const n of JSON.parse(fs.readFileSync(file, 'utf8')).nodes || []) {
      if (n.op === 'route' && n.origin?.file && n.origin.line) out.set(keyOf(n.attrs.method, n.attrs.path), { file: path.resolve(path.dirname(file), n.origin.file), line: n.origin.line });
    }
    return out;
  }
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((text, i) => {
    const m = /^\s*@route\s+(\w+)\s+"([^"]+)"/.exec(text);
    if (m && !out.has(keyOf(m[1], m[2]))) out.set(keyOf(m[1], m[2]), { file, line: i + 1 });
  });
  return out;
}

/** Same code-surface pick as `cwl drift`: dir -> src/webir.json, else routes.cwl. */
function codeSurface(codePath) {
  const p = path.resolve(codePath);
  if (!fs.statSync(p).isDirectory()) return p;
  const wj = path.join(p, 'src/webir.json');
  return fs.existsSync(wj) ? wj : path.join(p, 'routes.cwl');
}

/** @returns {Promise<{ok:boolean, report:object, hole?:object}>} throws when the CWL side cannot be read (callers fail closed) */
export async function checkCodeDrift(cwlFile, codePath, { cwlRoot } = {}) {
  // In-process, same steps as `cwl drift` (pillar scripts/cwl-cli.mjs) so a bundled copy needs no CWL checkout.
  const abs = path.resolve(cwlFile);
  const surface = codeSurface(codePath);
  const declared = canonicalizeCwlModule(parseCwlModule(fs.readFileSync(abs, 'utf8'), abs));
  let codeCwl;
  if (surface.endsWith('.json')) { // WebIR snapshot: the VS Code bundle preloads WebIR + emitter (addon/vscode/entry.mjs)
    let webir, emit;
    const bundled = globalThis.__HELIX_BUNDLED?.['webir/emit.mjs'];
    if (bundled) ({ webir, emit } = bundled);
    else {
      const hub = path.join(resolveCwlRoot(cwlRoot), 'scripts', 'hub-ingest');
      emit = await import(pathToFileURL(path.join(hub, 'hub-emit-cwl-webir.mjs')).href);
      webir = await (await import(pathToFileURL(path.join(hub, 'load-webir.mjs')).href)).loadWebir();
    }
    codeCwl = emit.emitCwlFromWebirModule(webir.moduleFromGoldenSnapshot(fs.readFileSync(surface, 'utf8')), { moduleName: 'code_surface' }).text;
  } else codeCwl = fs.readFileSync(surface, 'utf8');
  const report = { ...cwlDrift(declared, canonicalizeCwlModule(parseCwlModule(codeCwl, surface))), path: abs, code: surface };

  const want = await aiToolsOf(path.resolve(cwlFile), cwlRoot);
  const got = await aiToolsOf(codeSurface(codePath), cwlRoot);
  report.aiTools = [];
  for (const [route, tools] of got) {
    const allowed = new Map((want.get(route) || []).map((t) => [t.name, t]));
    for (const t of tools) {
      const d = allowed.get(t.name);
      if (!d) report.aiTools.push({ route, tool: t.name, change: 'undeclared' });
      else if (d.max != null && !(t.max <= d.max)) report.aiTools.push({ route, tool: t.name, change: 'max', declared: d.max, code: t.max ?? null });
    }
  }
  report.ok = report.ok && report.aiTools.length === 0;

  if (report.ok) return { ok: true, report };
  const parts = [
    report.addedRoutes?.length && `${report.addedRoutes.length} undeclared route(s): ${report.addedRoutes.join(', ')}`,
    report.missingRoutes?.length && `${report.missingRoutes.length} declared route(s) missing`,
    ['auth', 'csrf', 'rate', 'valueShapes'].map((k) => report[k]?.length && `${k}: ${report[k].map((x) => `${x.route}${x.change ? ` ${x.change}` : ''}`).join(', ')}`).filter(Boolean).join('; '),
    report.aiTools.length && `ai tools outside the declared allowlist: ${report.aiTools.map((x) => `${x.route} ${x.tool}${x.change === 'max' ? ' (max)' : ''}`).join(', ')}`,
  ].filter(Boolean);
  // Where to point the diagnostic: the drifted route's line in the code, else its declaration in the .cwl.
  const at = routeLocations(surface), declaredAt = routeLocations(abs);
  const keys = [...report.addedRoutes, ...report.missingRoutes, ...['auth', 'csrf', 'rate', 'valueShapes'].flatMap((k) => report[k].map((x) => x.route)), ...report.aiTools.map((x) => x.route)];
  const locations = [...new Set(keys)].map((route) => {
    const here = at.get(route);
    return { route, ...(here && fs.existsSync(here.file) ? here : declaredAt.get(route) || { file: abs, line: 1 }) };
  });
  return { ok: false, report, hole: { code: 'HX-CODE-DRIFT', reason: `code differs from declared .cwl — ${parts.join('; ')}`, locations } };
}
