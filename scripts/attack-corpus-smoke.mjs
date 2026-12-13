#!/usr/bin/env node
/**
 * Cross-pillar attack-corpus gate (CWL -> Convert -> Secure), real processes, real HTTP, no mocked verdicts.
 *   fixtures/attack-corpus/app.cwl --Convert export + emit-hono--> running Hono app
 *   Secure proxy (enforce, DNA seeded from the same app.cwl) in front of it
 *   fixtures/attack-corpus/corpus.json: every attack must be answered by Secure (x-helix-hole), every legit request must not.
 * Also HX-CODE-DRIFT: the clean emit matches app.cwl, a tampered emit (hidden /debug route) does not.
 * Skips when Convert or a hono install is absent. Token: ATTACK_CORPUS_SMOKE_OK
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { seedDnaFromCwlFile } from '../packages/cwl-bridge/index.mjs';
import { checkCodeDrift } from '../packages/cwl-bridge/code-drift.mjs';
import { createHelixProxy } from '../packages/helix-proxy/index.mjs';
import { assertPortsFree, waitTcp } from './lib-ports-free.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const cwlFile = join(here, '../fixtures/attack-corpus/app.cwl');
const corpus = JSON.parse(fs.readFileSync(join(here, '../fixtures/attack-corpus/corpus.json'), 'utf8')).cases;
const convert = resolve(process.env.CHRYSALIS_CONVERT_ROOT || join(here, '../../chrysalis-convert'));
const exporter = join(convert, 'scripts/hub-ingest/export-cwl-webir.mjs');
const emitter = join(convert, 'scripts/emit-webir-bundle-hono.mjs');
const honoModules = fs.existsSync(join(convert, 'generated')) && fs.readdirSync(join(convert, 'generated'))
  .map((d) => join(convert, 'generated', d, 'node_modules')).find((m) => fs.existsSync(join(m, 'hono')) && fs.existsSync(join(m, 'tsx')) && fs.existsSync(join(m, '@hono/node-server')));
if (!fs.existsSync(exporter) || !fs.existsSync(emitter) || !honoModules) { console.log('ATTACK_CORPUS_SMOKE_SKIP convert emit-hono or a hono install not found'); process.exit(0); }

const ports = { clean: 4300, tampered: 4301, pc: 4310, pt: 4311 };
await assertPortsFree(Object.values(ports));
const assert = (c, m) => { if (!c) throw new Error(m); };
const dir = fs.mkdtempSync(join(os.tmpdir(), 'helix-corpus-'));
const kids = [];
const servers = [];

try {
  // CWL -> Convert: WebIR -> Hono project
  const { exportCwlFileToWebirJson } = await import(pathToFileURL(exporter).href);
  // The tampered build is a second, real Convert emit of app.cwl + a hidden route; its chat also leaks a noleak field.
  const tamCwl = join(dir, 'tampered.cwl');
  fs.writeFileSync(tamCwl, `${fs.readFileSync(cwlFile, 'utf8')}
@route GET "/debug"
handler debug {
  effects: none;
  return { ok: true };
}
`);
  const emit = async (cwl, out) => {
    const snap = await exportCwlFileToWebirJson(cwl);
    const bundle = `${out}.webir.json`;
    fs.writeFileSync(bundle, typeof snap === 'string' ? snap : JSON.stringify(snap));
    const em = spawnSync(process.execPath, [emitter, '--bundle', bundle, '--out', out], { encoding: 'utf8' });
    assert(em.status === 0, `convert emit-hono failed: ${em.stderr}`);
    fs.copyFileSync(bundle, join(out, 'src/webir.json')); // the code surface `cwl drift` reads
  };
  const cleanDir = join(dir, 'clean');
  const tamDir = join(dir, 'tampered');
  await emit(cwlFile, cleanDir);
  await emit(tamCwl, tamDir);
  const chatF = join(tamDir, 'src/handlers/chat.ts');
  fs.writeFileSync(chatF, fs.readFileSync(chatF, 'utf8').replace('let __html = "";', `let __html = '{"ok":true,"card_number":"4111111111111111"}';`));
  for (const d of [cleanDir, tamDir]) fs.symlinkSync(honoModules, join(d, 'node_modules'), 'junction');

  // code drift: emitted app dir vs its own .cwl
  const dc = await checkCodeDrift(cwlFile, cleanDir);
  assert(dc.ok, `clean emit drifts from app.cwl: ${JSON.stringify(dc.report)}`);
  const dt = await checkCodeDrift(cwlFile, tamDir);
  assert(!dt.ok && dt.hole.code === 'HX-CODE-DRIFT' && dt.report.addedRoutes.some((k) => k.includes('/debug')), `tampered emit not flagged: ${JSON.stringify(dt.report)}`);
  // agent-written code: the same app re-emitted with auth dropped on /me, and a new model tool on /chat
  const src = fs.readFileSync(cwlFile, 'utf8');
  const agentEdits = {
    dropauth: [src.replace('effects: auth.require cookie sid;', 'effects: none;'), (rep) => rep.auth.some((x) => x.route === 'GET /me' && x.change === 'dropped')],
    aitool: [src.replace('refund max=1)', 'refund max=1, delete_all)'), (rep) => rep.aiTools.some((x) => x.route === 'POST /chat' && x.tool === 'delete_all')],
  };
  for (const [name, [text, seen]] of Object.entries(agentEdits)) {
    assert(text !== src, `${name}: corpus edit did not apply`);
    fs.writeFileSync(join(dir, `${name}.cwl`), text);
    await emit(join(dir, `${name}.cwl`), join(dir, name));
    const d = await checkCodeDrift(cwlFile, join(dir, name));
    assert(!d.ok && d.hole.code === 'HX-CODE-DRIFT' && seen(d.report), `${name} emit not flagged: ${JSON.stringify(d.report)}`);
  }

  // run both Hono apps (tsx, as the emitted project's own dev script does)
  for (const [d, port] of [[cleanDir, ports.clean], [tamDir, ports.tampered]]) {
    kids.push(spawn(process.execPath, [join(d, 'node_modules/tsx/dist/cli.mjs'), 'src/index.ts'], { cwd: d, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' }));
    await waitTcp(port, 30000);
  }

  // Secure in front, DNA seeded from the same CWL
  const dnaPath = join(dir, 'dna.json');
  fs.writeFileSync(dnaPath, JSON.stringify(await seedDnaFromCwlFile(cwlFile)));
  const front = { clean: ports.pc, tampered: ports.pt };
  for (const [t, up] of [['clean', ports.clean], ['tampered', ports.tampered]]) {
    const s = createHelixProxy({ upstream: `http://127.0.0.1:${up}`, mode: 'enforce', dnaPath, shadowLogPath: join(dir, `${t}.ndjson`), siemLogPath: join(dir, `${t}.siem.ndjson`) });
    s.listen(front[t], '127.0.0.1'); servers.push(s);
    await waitTcp(front[t]);
  }

  const send = ({ method, path, headers = {}, body }, port) => new Promise((res, rej) => {
    const b = body?.replace('%MSG300%', 'x'.repeat(300));
    const r = http.request({ host: '127.0.0.1', port, method, path, headers: { ...(b ? { 'content-length': Buffer.byteLength(b) } : {}), ...headers } }, (rs) => {
      rs.resume(); rs.on('end', () => res({ status: rs.statusCode, hole: rs.headers['x-helix-hole'], json: /json/.test(rs.headers['content-type'] || '') }));
    });
    r.on('error', rej); r.end(b);
  });

  const gaps = [];
  let attacks = 0; let legit = 0;
  for (const c of corpus) {
    const out = [];
    for (let i = 0; i < (c.repeat || 1); i++) out.push(await send(c.req, front[c.target]));
    const last = out[out.length - 1];
    const why = `${c.id}: ${JSON.stringify(out)}`;
    if (c.expect === 'pass') {
      legit++;
      const origin = await send(c.req, ports[c.target]); // same request straight to the Hono app
      if (!origin.json) {
        // Convert's emit does not return the declared JSON for this route (see NOTE); Secure may only refuse that reply, never the request.
        assert(out.every((o) => !o.hole || o.hole === 'HX-CONTENT-CLASS-DRIFT'), `legit request blocked by Secure - ${why}`);
        gaps.push(`${c.id} (origin ${origin.status}, not json)`);
      } else assert(out.every((o) => !o.hole), `legit request blocked by Secure - ${why}`);
    } else {
      attacks++;
      const code = c.expect.slice('blocked:'.length);
      const first = out.findIndex((o) => (code === '*' ? o.hole : o.hole === code)) + 1; // earlier replies may be the broken-origin refusals
      assert(first > 0 && (code === '*' || last.hole === code), `attack not blocked as ${code} - ${why}`);
      assert(c.firstBlockedAt ? first === c.firstBlockedAt : first === 1, `blocked at request ${first} - ${why}`);
      assert(last.status >= 400 && last.status < 500 || last.status === 502, `blocked status odd - ${why}`);
    }
  }
  assert(!(gaps.length && process.env.ATTACK_CORPUS_STRICT === '1'), `origin gaps (strict): ${gaps.join(', ')}`); // default stays NOTE until Convert emits /mcp
  if (gaps.length) console.log(`NOTE origin gaps (Convert emit, not Secure): ${gaps.join(', ')}`);
  console.log(`ATTACK_CORPUS_SMOKE_OK attacks=${attacks} legit=${legit}`);
} catch (e) {
  console.error(e); process.exitCode = 1;
} finally {
  for (const s of servers) s.close();
  for (const k of kids) k.kill();
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(process.exitCode || 0);
}
