#!/usr/bin/env node
/**
 * CWL RFC 0049/0050 enforcement end to end: seed DNA from CWL gold 98+99 (facts from cwlEnforcementFacts),
 * run the real proxy in enforce and shadow mode on private ports (4210-4214), send real requests.
 * Proves HX-AUTH (auth.missing), HX-CSRF (csrf.missing / csrf.mismatch), HX-RATE (rate.exceeded, 429),
 * shadow logs-but-passes, legit traffic passes. Token: ENFORCE_SMOKE_OK
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { join } from 'node:path';
import { seedDnaFromCwlFile, resolveCwlRoot } from '../packages/cwl-bridge/index.mjs';
import { createHelixProxy } from '../packages/helix-proxy/index.mjs';
import { assertPortsFree, waitTcp } from './lib-ports-free.mjs';

const ports = { up: 4210, enf: 4211, shd: 4212 };
await assertPortsFree(Object.values(ports));
const assert = (c, m) => { if (!c) throw new Error(m); };

const gold = join(resolveCwlRoot(), 'fixtures/language-gold');
const a = await seedDnaFromCwlFile(join(gold, '98-enforce-auth-csrf/routes.cwl'));
const b = await seedDnaFromCwlFile(join(gold, '99-enforce-rate/routes.cwl'));
const route = (p, m) => a.routes.concat(b.routes).find((r) => r.path_template === p && r.method === m);
assert(route('/transfer', 'POST')?.enforce?.csrf?.cookie === 'csrf', 'csrf fact seeded');
assert(route('/me', 'GET')?.enforce?.auth?.cookie === 'sid', 'auth fact seeded');
assert(route('/login', 'POST')?.enforce?.rate?.burst === 3, 'rate fact seeded');
assert(a.enforce_holes?.some((h) => h.path === '/loose' && h.holes.includes('auth-cookie-unnamed')), 'fact holes reported, not enforced');
assert(!route('/loose', 'POST').enforce, 'unnamed cookies enforce nothing');

const dir = fs.mkdtempSync(join(os.tmpdir(), 'helix-enforce-'));
const dnaPath = join(dir, 'dna.json');
fs.writeFileSync(dnaPath, JSON.stringify({ ...a, routes: a.routes.concat(b.routes) }));

const upstream = http.createServer((q, r) => { q.resume(); r.writeHead(200, { 'content-type': 'application/json' }); r.end(q.url === '/transfer' ? '{"ok":true,"to":"bob"}' : '{"ok":true}'); });
await new Promise((r) => upstream.listen(ports.up, '127.0.0.1', r));
const mk = (mode, port, tag) => {
  const s = createHelixProxy({ upstream: `http://127.0.0.1:${ports.up}`, mode, dnaPath, shadowLogPath: join(dir, `${tag}.ndjson`), siemLogPath: join(dir, `${tag}.siem.ndjson`) });
  s.listen(port, '127.0.0.1');
  return s;
};
const enf = mk('enforce', ports.enf, 'enf');
const shd = mk('shadow', ports.shd, 'shd');
await waitTcp(ports.enf); await waitTcp(ports.shd);

const send = (port, method, p, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(body ? { 'content-length': Buffer.byteLength(body) } : {}), ...headers } }, (res) => {
    res.resume(); res.on('end', () => resolve({ status: res.statusCode, hole: res.headers['x-helix-hole'], shadow: res.headers['x-helix-shadow-hole'] }));
  });
  r.on('error', reject); r.end(body);
});
const form = { 'content-type': 'application/x-www-form-urlencoded' };
const ok = { cookie: 'sid=s1; csrf=tv9z', 'x-csrf-token': 'tv9z', ...form };
let n = 0; // distinct clients via x-api-key so rate counters never collide between cases
const hook = () => ({ 'x-api-key': `k${n++}` });

try {
  // legit traffic passes (enforce)
  assert((await send(ports.enf, 'GET', '/me', { headers: { cookie: 'sid=s1' } })).status === 200, 'legit GET /me');
  assert((await send(ports.enf, 'POST', '/transfer', { headers: ok, body: 'to=bob' })).status === 200, 'legit POST /transfer (header token)');
  assert((await send(ports.enf, 'POST', '/transfer', { headers: { cookie: 'sid=s1; csrf=tv9z', ...form }, body: 'to=bob&csrf=tv9z' })).status === 200, 'legit POST /transfer (form field token)');
  assert((await send(ports.enf, 'POST', '/loose', { body: 'x=1', headers: form })).status === 200, 'unnamed-cookie route not enforced');
  assert((await send(ports.enf, 'POST', '/hook', { headers: hook(), body: '' })).status === 200, 'legit POST /hook');

  // each reject code fires in enforce
  let r = await send(ports.enf, 'GET', '/me');
  assert(r.status === 403 && r.hole === 'HX-AUTH', `auth.missing: ${JSON.stringify(r)}`);
  r = await send(ports.enf, 'GET', '/me', { headers: { cookie: 'sid=' } });
  assert(r.hole === 'HX-AUTH', 'empty session cookie rejected');
  r = await send(ports.enf, 'POST', '/transfer', { headers: { cookie: 'sid=s1; csrf=tv9z', ...form }, body: 'to=bob' });
  assert(r.status === 403 && r.hole === 'HX-CSRF', `csrf.missing (no token): ${JSON.stringify(r)}`);
  r = await send(ports.enf, 'POST', '/transfer', { headers: { cookie: 'sid=s1', 'x-csrf-token': 'tv9z', ...form }, body: 'to=bob' });
  assert(r.hole === 'HX-CSRF', 'csrf.missing (no cookie)');
  r = await send(ports.enf, 'POST', '/transfer', { headers: { cookie: 'sid=s1; csrf=tv9z', 'x-csrf-token': 'other', ...form }, body: 'to=bob' });
  assert(r.status === 403 && r.hole === 'HX-CSRF', 'csrf.mismatch');
  r = await send(ports.enf, 'POST', '/transfer', { headers: { 'x-csrf-token': 'tv9z', ...form }, body: 'to=bob' });
  assert(r.hole === 'HX-AUTH', 'auth checked before csrf');

  // rate: /search rpm 60 (ip) -> 61st in the window is 429; /login burst 3 (session); /hook per header key
  let last;
  for (let i = 0; i < 60; i++) last = await send(ports.enf, 'GET', '/search');
  assert(last.status === 200, '60th /search passes');
  last = await send(ports.enf, 'GET', '/search');
  assert(last.status === 429 && last.hole === 'HX-RATE', `rate.exceeded rpm: ${JSON.stringify(last)}`);
  const login = (sid) => send(ports.enf, 'POST', '/login', { headers: { cookie: `sid=${sid}`, ...form }, body: 'x=1' });
  const L = [await login('a'), await login('a'), await login('a'), await login('a')];
  assert(L.slice(0, 3).every((x) => x.status === 200) && L[3].status === 429, `burst 3 per session: ${L.map((x) => x.status)}`);
  assert((await login('b')).status === 200, 'other session has its own counter');
  const hk = { 'x-api-key': 'same' };
  assert((await send(ports.enf, 'POST', '/hook', { headers: hk, body: '' })).status === 200, 'hook key first');
  assert((await send(ports.enf, 'POST', '/hook', { headers: { 'x-api-key': 'other' }, body: '' })).status === 200, 'hook other key');

  // shadow: hole logged + header, request still passes
  r = await send(ports.shd, 'GET', '/me');
  assert(r.status === 200 && r.shadow === 'HX-AUTH', `shadow auth: ${JSON.stringify(r)}`);
  r = await send(ports.shd, 'POST', '/transfer', { headers: { cookie: 'sid=s1; csrf=tv9z', 'x-csrf-token': 'bad', ...form }, body: 'to=bob' });
  assert(r.status === 200 && r.shadow === 'HX-CSRF', 'shadow csrf');
  for (let i = 0; i < 60; i++) await send(ports.shd, 'GET', '/search');
  r = await send(ports.shd, 'GET', '/search');
  assert(r.status === 200 && r.shadow === 'HX-RATE', 'shadow rate');
  assert((await send(ports.shd, 'GET', '/me', { headers: { cookie: 'sid=s1' } })).shadow === undefined, 'shadow: legit has no hole');
  await new Promise((s) => setTimeout(s, 200));
  const log = ['shd.ndjson', 'shd.siem.ndjson'].map((f) => (fs.existsSync(join(dir, f)) ? fs.readFileSync(join(dir, f), 'utf8') : '')).join('\n');
  for (const c of ['HX-AUTH', 'HX-CSRF', 'HX-RATE']) assert(log.includes(c), `${c} logged in shadow`);
  assert(!log.includes('tv9z'), 'log never carries token/cookie values');
  console.log('ENFORCE_SMOKE_OK');
} catch (e) {
  console.error(e); process.exitCode = 1;
} finally {
  enf.close(); shd.close(); upstream.close();
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(process.exitCode || 0);
}
