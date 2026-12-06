/**
 * Helix DNA core — trust nothing until certified.
 * v0: method + host + path template; JSON key fingerprint only for json routes.
 * Static assets collapse by extension (double-star glob) so learn stays quiet on hashed bundles.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** @typedef {{ method: string, path: string, host?: string, status?: number, contentType?: string, body?: unknown, requestContentType?: string, requestBody?: unknown, query?: string|Record<string, unknown>|null }} Observation */
/** @typedef {{ method: string, path_template: string, host: string, content_class: string, status_classes: number[], response_key_fingerprint: string|null, request_key_fingerprint?: string|null, query_key_fingerprint?: string|null }} DnaRoute */
/** @typedef {{ schema: 'app-dna-v1', app_id: string, created_at: string, mode: 'draft'|'certified', parent_hash: string|null, routes: DnaRoute[], holes: object[], signature?: { alg: string, key_id: string, value: string } }} AppDna */

/** File extensions treated as static assets (collapsed in DNA). */
export const STATIC_EXT_RE =
  /\.(js|mjs|cjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|wasm)$/i;

export function pathTemplate(path) {
  const raw = String(path || '/').split('?')[0] || '/';
  const staticMatch = raw.match(STATIC_EXT_RE);
  if (staticMatch) {
    const ext = staticMatch[1].toLowerCase().replace('jpeg', 'jpg');
    return `/**/*.${ext === 'jpeg' ? 'jpg' : ext}`;
  }
  return raw
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:id')
    .replace(/\/[0-9a-f]{16,}/gi, '/:id')
    .replace(/\/\d+/g, '/:id');
}

export function isStaticAssetPath(path) {
  return STATIC_EXT_RE.test(String(path || '/').split('?')[0] || '/');
}

/**
 * Cookie **names** from one or more Set-Cookie headers. Values are never read: a session
 * token is the secret we are protecting, and DNA is a file operators copy around.
 * @param {string|string[]|undefined|null} setCookie
 * @returns {string[]} sorted, deduped
 */
export function setCookieNames(setCookie) {
  if (!setCookie) return [];
  const list = Array.isArray(setCookie) ? setCookie : [setCookie];
  const names = new Set();
  for (const raw of list) {
    const first = String(raw || '').split(';')[0];
    const eq = first.indexOf('=');
    const name = (eq >= 0 ? first.slice(0, eq) : first).trim();
    if (name) names.add(name);
  }
  return [...names].sort();
}

/**
 * Cookie **policy** flags from Set-Cookie (CWL tip 1.0.43 shape). Never the token value —
 * everything before the first `;` is discarded except the name.
 * @param {string|string[]|undefined|null} setCookie
 * @returns {Record<string, { httponly?: boolean, secure?: boolean, path?: string, samesite?: string }>}
 */
export function setCookiePolicy(setCookie) {
  if (!setCookie) return {};
  const list = Array.isArray(setCookie) ? setCookie : [setCookie];
  /** @type {Record<string, { httponly?: boolean, secure?: boolean, path?: string, samesite?: string }>} */
  const out = {};
  for (const raw of list) {
    const parts = String(raw || '')
      .split(';')
      .map((p) => p.trim())
      .filter(Boolean);
    if (!parts.length) continue;
    const eq = parts[0].indexOf('=');
    const name = (eq >= 0 ? parts[0].slice(0, eq) : parts[0]).trim();
    if (!name) continue;
    /** @type {{ httponly?: boolean, secure?: boolean, path?: string, samesite?: string }} */
    const attrs = { ...(out[name] || {}) };
    for (let i = 1; i < parts.length; i++) {
      const seg = parts[i];
      const low = seg.toLowerCase();
      if (low === 'httponly') {
        attrs.httponly = true;
        continue;
      }
      if (low === 'secure') {
        attrs.secure = true;
        continue;
      }
      const kv = /^([a-z]+)=(.*)$/i.exec(seg);
      if (!kv) continue;
      const key = kv[1].toLowerCase();
      const val = kv[2].trim();
      if (key === 'path' && /^\/[A-Za-z0-9_./-]*$/.test(val)) attrs.path = val;
      if (key === 'samesite' && /^(lax|strict|none)$/i.test(val)) attrs.samesite = val.toLowerCase();
    }
    out[name] = attrs;
  }
  return out;
}

/**
 * Observation form of Set-Cookie: **name + policy flags**, never the token.
 * `sid=secret; HttpOnly; Path=/` → `sid; HttpOnly; Path=/`
 * @param {string|string[]|undefined|null} setCookie
 * @returns {string[]}
 */
export function setCookieObservation(setCookie) {
  if (!setCookie) return [];
  const list = Array.isArray(setCookie) ? setCookie : [setCookie];
  /** @type {string[]} */
  const out = [];
  for (const raw of list) {
    const parts = String(raw || '')
      .split(';')
      .map((p) => p.trim())
      .filter(Boolean);
    if (!parts.length) continue;
    const eq = parts[0].indexOf('=');
    const name = (eq >= 0 ? parts[0].slice(0, eq) : parts[0]).trim();
    if (!name) continue;
    const flags = parts.slice(1);
    out.push(flags.length ? `${name}; ${flags.join('; ')}` : name);
  }
  return out;
}

/**
 * Where a redirect points, as a certifiable shape rather than a URL.
 *
 * Relative and same-host targets collapse to `self` so ordinary navigation does not churn
 * the certificate; anything else is recorded as the bare hostname, which is the part that
 * turns an open redirect into an exfiltration path.
 *
 * @param {string|undefined|null} location Location header
 * @param {string|undefined|null} selfHost request host
 * @returns {string|null} `self`, a hostname, or null when there is no redirect
 */
export function redirectTarget(location, selfHost) {
  const loc = String(location || '').trim();
  if (!loc) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(loc)) return 'self';
  let url;
  try {
    url = new URL(loc);
  } catch {
    return 'unparseable';
  }
  const host = String(selfHost || '').toLowerCase().split(':')[0];
  const target = url.hostname.toLowerCase();
  return host && target === host ? 'self' : target;
}

export function contentClass(contentType) {
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('json')) return 'json';
  if (ct.includes('html')) return 'html';
  return 'other';
}

/**
 * Sorted JSON key paths (depth ≤ 2). Arrays/scalars are leaves (not descended).
 * Flat `{a,b}` → `a,b` (unchanged). Nested `{data:{x:1}}` → `data,data.x`.
 * @param {unknown} body
 * @param {{ maxDepth?: number }} [opts]
 * @returns {string|null}
 */
export function responseKeyFingerprint(body, opts = {}) {
  if (body == null) return null;
  if (typeof body !== 'object' || Array.isArray(body)) return 'scalar';
  const maxDepth = opts.maxDepth == null ? 2 : Number(opts.maxDepth);
  const paths = [];
  collectKeyPaths(body, '', 1, maxDepth, paths);
  return paths.sort().join(',');
}

/**
 * @param {Record<string, unknown>} obj
 * @param {string} prefix
 * @param {number} depth 1 = top-level
 * @param {number} maxDepth
 * @param {string[]} out
 */
function collectKeyPaths(obj, prefix, depth, maxDepth, out) {
  for (const k of Object.keys(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    out.push(path);
    if (depth >= maxDepth) continue;
    const v = obj[k];
    if (v != null && typeof v === 'object' && !Array.isArray(v)) {
      collectKeyPaths(v, path, depth + 1, maxDepth, out);
    }
  }
}

/**
 * Sorted unique query *names* (values ignored). From path `?a=1&b=`, search string, or object keys.
 * @param {string|Record<string, unknown>|URLSearchParams|null|undefined} input
 * @returns {string} comma-joined names (possibly empty)
 */
export function queryKeyFingerprint(input) {
  const names = new Set();
  if (input == null || input === '') return '';
  if (typeof input === 'object' && !(input instanceof URLSearchParams) && !Array.isArray(input)) {
    for (const k of Object.keys(input)) names.add(k);
    return [...names].sort().join(',');
  }
  if (input instanceof URLSearchParams) {
    for (const k of input.keys()) names.add(k);
    return [...names].sort().join(',');
  }
  let search = String(input);
  if (search.includes('?')) {
    search = search.slice(search.indexOf('?') + 1);
  } else if (search.startsWith('/')) {
    // Path without query string — no names
    return '';
  }
  if (search.includes('#')) search = search.slice(0, search.indexOf('#'));
  if (!search) return '';
  for (const part of search.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const raw = eq === -1 ? part : part.slice(0, eq);
    try {
      const k = decodeURIComponent(raw.replace(/\+/g, ' '));
      if (k) names.add(k);
    } catch {
      if (raw) names.add(raw);
    }
  }
  return [...names].sort().join(',');
}

export function routeKey(routeOrParts) {
  const host = routeOrParts.host || 'default';
  const method = String(routeOrParts.method || 'GET').toUpperCase();
  const path_template = routeOrParts.path_template || pathTemplate(routeOrParts.path || '/');
  return `${host} ${method} ${path_template}`;
}

/**
 * @param {Observation[]} observations
 * @param {{ app_id?: string, mode?: 'draft'|'certified' }} [opts]
 * @returns {AppDna}
 */
export function learnFromObservations(observations, opts = {}) {
  /** @type {Map<string, any>} */
  const byRoute = new Map();

  for (const obs of observations) {
    const method = String(obs.method || 'GET').toUpperCase();
    const host = String(obs.host || 'default').toLowerCase();
    const path_template = pathTemplate(obs.path);
    const klass = contentClass(obs.contentType);
    const key = `${host} ${method} ${path_template}`;
    let route = byRoute.get(key);
    if (!route) {
      route = {
        host,
        method,
        path_template,
        content_class: klass,
        status_classes: new Set(),
        response_key_fingerprint: klass === 'json' ? responseKeyFingerprint(obs.body) : null,
        request_key_fingerprint: null,
        query_names: new Set(),
        cookie_names: new Set(),
        cookie_policy: {},
        redirect_targets: new Set(),
      };
      byRoute.set(key, route);
    }
    if (obs.status != null) {
      route.status_classes.add(Math.floor(Number(obs.status) / 100) * 100);
    }
    if (klass === 'json') {
      route.content_class = 'json';
      const fp = responseKeyFingerprint(obs.body);
      if (fp != null) route.response_key_fingerprint = fp;
    }
    const reqKlass = contentClass(obs.requestContentType);
    if (reqKlass === 'json' && obs.requestBody != null) {
      const rfp = responseKeyFingerprint(obs.requestBody);
      if (rfp != null) route.request_key_fingerprint = rfp;
    }
    const qSrc = obs.query != null ? obs.query : obs.path;
    const qfp = queryKeyFingerprint(qSrc);
    if (qfp) {
      for (const n of qfp.split(',')) route.query_names.add(n);
    }
    for (const name of setCookieNames(obs.setCookie)) route.cookie_names.add(name);
    const learnedPolicy = setCookiePolicy(obs.setCookie);
    for (const [name, attrs] of Object.entries(learnedPolicy)) {
      const prev = route.cookie_policy[name] || {};
      route.cookie_policy[name] = {
        httponly: Boolean(prev.httponly || attrs.httponly) || undefined,
        secure: Boolean(prev.secure || attrs.secure) || undefined,
        path: attrs.path || prev.path,
        samesite: attrs.samesite || prev.samesite,
      };
      for (const k of Object.keys(route.cookie_policy[name])) {
        if (route.cookie_policy[name][k] == null) delete route.cookie_policy[name][k];
      }
    }
    const target = redirectTarget(obs.location, obs.host);
    if (target) route.redirect_targets.add(target);
  }

  const routes = [...byRoute.values()]
    .map((r) => ({
      host: r.host,
      method: r.method,
      path_template: r.path_template,
      content_class: r.content_class,
      status_classes: [...r.status_classes].sort((a, b) => a - b),
      response_key_fingerprint: r.content_class === 'json' ? r.response_key_fingerprint : null,
      request_key_fingerprint: r.request_key_fingerprint || null,
      query_key_fingerprint: [...r.query_names].sort().join(','),
      // Empty arrays are a claim, not a gap: this route was observed and never minted a
      // cookie / redirected. Absent (legacy DNA) means unknown, and is not enforced.
      set_cookie_names: [...r.cookie_names].sort(),
      set_cookie_attrs: r.cookie_policy,
      redirect_targets: [...r.redirect_targets].sort(),
    }))
    .sort((a, b) => routeKey(a).localeCompare(routeKey(b)));

  return {
    schema: 'app-dna-v1',
    app_id: opts.app_id || 'demo',
    created_at: new Date().toISOString(),
    mode: opts.mode || 'draft',
    parent_hash: null,
    routes,
    holes: [],
  };
}

/**
 * @param {AppDna} a
 * @param {AppDna} b
 */
export function diffDna(a, b) {
  const key = (r) => routeKey(r);
  const aMap = new Map((a.routes || []).map((r) => [key(r), r]));
  const bMap = new Map((b.routes || []).map((r) => [key(r), r]));
  const added = [...bMap.keys()].filter((k) => !aMap.has(k));
  const removed = [...aMap.keys()].filter((k) => !bMap.has(k));
  const changed = [];
  for (const k of aMap.keys()) {
    if (!bMap.has(k)) continue;
    const left = aMap.get(k);
    const right = bMap.get(k);
    if ((left.response_key_fingerprint || null) !== (right.response_key_fingerprint || null)) {
      changed.push({
        route: k,
        field: 'response_key_fingerprint',
        from: left.response_key_fingerprint,
        to: right.response_key_fingerprint,
      });
    }
    if ((left.request_key_fingerprint || null) !== (right.request_key_fingerprint || null)) {
      changed.push({
        route: k,
        field: 'request_key_fingerprint',
        from: left.request_key_fingerprint,
        to: right.request_key_fingerprint,
      });
    }
    if ((left.query_key_fingerprint || null) !== (right.query_key_fingerprint || null)) {
      changed.push({
        route: k,
        field: 'query_key_fingerprint',
        from: left.query_key_fingerprint,
        to: right.query_key_fingerprint,
      });
    }
  }
  return {
    added,
    removed,
    changed,
    distance: added.length + removed.length + changed.length,
  };
}

const VALUE_KINDS = new Set(['string', 'int', 'bool', 'enum']);
const VALUE_MAX_LEN = 2048;
const VALUE_PATTERN_MAX_LEN = 256;
// shortcut: nested-quantifier heuristic + length caps stand in for a regex engine with a timeout; upgrade to RE2 if patterns ever come from untrusted authors.
const UNSAFE_PATTERN_RE = /\([^)]*[+*][^)]*\)\s*[+*{]/;

/**
 * Declared-shape check (CWL RFC 0046). Returns the failed rule name, or null when the value fits.
 * Never returns or logs the value itself.
 * @param {{ kind?: string, min?: number, max?: number, pattern?: string, enum?: unknown[] }} shape
 * @param {unknown} v
 */
export function valueShapeViolation(shape, v) {
  // Fail closed: shape data is untrusted until proven well-formed.
  if (!shape || typeof shape !== 'object' || !VALUE_KINDS.has(shape.kind)) return 'shape-invalid';
  for (const k of ['min', 'max']) if (shape[k] != null && !Number.isFinite(shape[k])) return 'shape-invalid';
  if (shape.pattern != null && typeof shape.pattern !== 'string') return 'shape-invalid';
  if (shape.kind === 'enum' && !Array.isArray(shape.enum)) return 'shape-invalid';
  const isStr = typeof v === 'string';
  if (shape.kind === 'enum') {
    return (isStr || typeof v === 'number' || typeof v === 'boolean') &&
      (shape.enum || []).some((e) => String(e) === String(v))
      ? null
      : 'enum';
  }
  if (shape.kind === 'bool') {
    return v === true || v === false || (isStr && /^(true|false|0|1)$/.test(v)) ? null : 'bool';
  }
  if (shape.kind === 'int') {
    const ok = (typeof v === 'number' && Number.isInteger(v)) || (isStr && /^-?\d{1,15}$/.test(v));
    if (!ok) return 'int';
    const n = Number(v);
    if (shape.min != null && n < shape.min) return 'min';
    if (shape.max != null && n > shape.max) return 'max';
    return null;
  }
  if (!isStr) return 'type';
  if (v.length > VALUE_MAX_LEN) return 'max';
  if (shape.min != null && v.length < shape.min) return 'min';
  if (shape.max != null && v.length > shape.max) return 'max';
  if (shape.pattern != null) {
    if (shape.pattern.length > VALUE_PATTERN_MAX_LEN || UNSAFE_PATTERN_RE.test(shape.pattern)) return 'pattern-unsafe';
    let re;
    try {
      re = new RegExp(`^(?:${shape.pattern})$`);
    } catch {
      return 'pattern-invalid';
    }
    if (!re.test(v)) return 'pattern';
  }
  return null;
}

/** HX-VALUE-DRIFT: first declared-shape violation as `where.name rule`, else null. Shapes come from DNA only. */
function valueDriftReason(route, req) {
  const vs = route.value_shapes;
  if (!vs || typeof vs !== 'object') return null;
  if (vs.unresolved) return 'shapes unresolved';
  if (vs.query && Object.keys(vs.query).length) {
    const q = req.query != null ? req.query : String(req.path || '').split('?')[1] || '';
    const params = typeof q === 'string' ? new URLSearchParams(q) : null;
    for (const [name, shape] of Object.entries(vs.query)) {
      const vals = params ? params.getAll(name) : [].concat(q[name] ?? []);
      if (!vals.length) {
        if (shape.required) return `query.${name} required`;
        continue;
      }
      for (const v of vals) {
        const rule = valueShapeViolation(shape, v);
        if (rule) return `query.${name} ${rule}`;
      }
    }
  }
  // JSON body, else the urlencoded form (an attacker must not dodge shapes by switching encoding)
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : req.form;
  if (vs.body && Object.keys(vs.body).length && body && typeof body === 'object') {
    for (const [name, shape] of Object.entries(vs.body)) {
      if (!Object.hasOwn(body, name)) {
        if (shape.required) return `body.${name} required`;
        continue;
      }
      const rule = valueShapeViolation(shape, body[name]);
      if (rule) return `body.${name} ${rule}`;
    }
  }
  return null;
}

/**
 * HX-AI-TOOL / HX-VALUE-DRIFT for MCP `tools/call` (RFC 0048). Declared allowlist only (D3): `dna.mcp` comes from CWL.
 * Unknown tool or undeclared argument -> HX-AI-TOOL; shape violation -> HX-VALUE-DRIFT.
 * A name declared by several servers must satisfy every declaration (the call carries no server id).
 */
function mcpToolViolation(dna, body) {
  const mcp = dna.mcp;
  if (!mcp || typeof mcp !== 'object' || !body || typeof body !== 'object') return null;
  for (const msg of Array.isArray(body) ? body : [body]) {
    if (!msg || msg.method !== 'tools/call') continue;
    if (mcp.unresolved) return { code: 'HX-AI-TOOL', reason: 'MCP tool declarations unresolved' };
    const p = msg.params;
    const name = p && typeof p === 'object' ? p.name : undefined;
    const decls = [];
    for (const sv of mcp.servers || []) for (const t of sv.tools || []) if (t.name === name) decls.push(t);
    if (typeof name !== 'string' || !decls.length) return { code: 'HX-AI-TOOL', reason: 'MCP tool not declared' };
    const args = p.arguments == null ? {} : p.arguments;
    if (typeof args !== 'object' || Array.isArray(args)) return { code: 'HX-VALUE-DRIFT', reason: `MCP tool ${name}: arguments not an object` };
    for (const t of decls) {
      const params = t.params || {};
      for (const k of Object.keys(args)) {
        if (!Object.hasOwn(params, k)) return { code: 'HX-AI-TOOL', reason: `MCP tool ${name}: undeclared argument ${k}` };
      }
      for (const [k, shape] of Object.entries(params)) {
        if (!Object.hasOwn(args, k)) {
          if (shape && shape.required) return { code: 'HX-VALUE-DRIFT', reason: `MCP tool ${name}: ${k} required` };
          continue;
        }
        const rule = valueShapeViolation(shape, args[k]);
        if (rule) return { code: 'HX-VALUE-DRIFT', reason: `MCP tool ${name}: ${k} ${rule}` };
      }
    }
  }
  return null;
}

/**
 * Declared enforcement (CWL RFC 0049/0050). `route.enforce` = facts from cwlEnforcementFacts, seeded by cwl-bridge. Never learned.
 * Order: rate, auth, csrf. Reasons name the reject code only, never a cookie or token value.
 * shortcut: auth checks that the named session cookie is present and non-empty; the host's session store (liveness) is not consulted. Upgrade: a host lookup hook.
 * shortcut: csrf reads header x-csrf-token or an urlencoded `csrf` field (req.form); multipart bodies are not parsed (missing -> csrf.missing).
 */
export function createRateState() {
  return new Map();
}
function cookieValue(headers, name) {
  for (const part of String(headers?.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}
function timingEq(a, b) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function rateExceeded(route, r, req) {
  const state = req.rateState;
  if (!state || !r) return false;
  const h = req.headers || {};
  let key = req.ip || 'unknown';
  if (r.by === 'session') key = cookieValue(h, req.sessionCookie || route.enforce?.auth?.cookie || 'sid') || key;
  else if (r.by === 'header') key = h[String(r.header).toLowerCase()] || key;
  const id = `${route.method} ${route.path_template}\0${key}`;
  const now = req.now ?? Date.now();
  let c = state.get(id);
  if (!c || now - c.win >= r.windowSeconds * 1000) c = { win: now, n: 0, sec: now, sn: 0 };
  if (now - c.sec >= 1000) { c.sec = now; c.sn = 0; }
  c.n += 1; c.sn += 1;
  // shortcut: in-memory, per-process, fixed window; at most 10000 live keys (expired swept, then oldest dropped). Upgrade: shared store for multi-replica.
  if (!state.has(id) && state.size >= 10000) {
    for (const [k, v] of state) if (now - v.win >= 60000) state.delete(k);
    if (state.size >= 10000) state.delete(state.keys().next().value);
  }
  state.set(id, c);
  return c.n > r.rpm || c.sn > r.burst;
}
export function enforceViolation(route, req) {
  const e = route.enforce;
  if (!e) return null;
  const where = `${route.method} ${route.path_template}`;
  if (rateExceeded(route, e.rate, req)) return { code: 'HX-RATE', reject: 'rate.exceeded', reason: `rate.exceeded on ${where}` };
  const h = req.headers || {};
  if (e.auth?.cookie && !cookieValue(h, e.auth.cookie)) return { code: 'HX-AUTH', reject: 'auth.missing', reason: `auth.missing on ${where}` };
  if (e.csrf?.cookie) {
    const c = cookieValue(h, e.csrf.cookie);
    const tok = String(h['x-csrf-token'] || req.form?.csrf || '');
    if (!c || !tok) return { code: 'HX-CSRF', reject: 'csrf.missing', reason: `csrf.missing on ${where}` };
    if (!timingEq(c, tok)) return { code: 'HX-CSRF', reject: 'csrf.mismatch', reason: `csrf.mismatch on ${where}` };
  }
  return null;
}
/**
 * Request-time check: route in DNA? Optional query-name + JSON request-key fingerprints.
 * @param {AppDna|null|undefined} dna
 * @param {{ method?: string, path?: string, host?: string, contentType?: string, body?: unknown, query?: string|Record<string, unknown>|null }} req
 */
export function scoreRequest(dna, req) {
  if (!dna || !Array.isArray(dna.routes)) {
    return {
      allow: false,
      hole: { code: 'HX-NO-DNA', reason: 'No certified DNA loaded' },
    };
  }
  const method = String(req.method || 'GET').toUpperCase();
  const host = String(req.host || 'default').toLowerCase();
  const rawPath = String(req.path || '/').split('?')[0] || '/';
  const path_template = pathTemplate(req.path);
  // A certified literal surface wins over the static-asset collapse: CWL-seeded DNA carries
  // `/connect/qr.png` verbatim, while learn collapses hashed bundles to `/**/*.png`. Both must
  // match, and only routes already in DNA can match either way — this narrows, never loosens.
  const candidates = rawPath === path_template ? [path_template] : [rawPath, path_template];
  // RFC-0023: when DNA stamps any non-default host, host is part of identity (no cross-host fallback).
  const hostBound = dna.routes.some((r) => String(r.host || 'default').toLowerCase() !== 'default');
  let route = null;
  for (const candidate of candidates) {
    route = dna.routes.find(
      (r) => r.method === method && r.path_template === candidate && (r.host || 'default') === host,
    );
    if (!route && !hostBound) {
      // Default-only DNA: allow method+path match when Host header omitted/mismatched.
      route = dna.routes.find((r) => r.method === method && r.path_template === candidate);
    }
    if (route) break;
  }
  if (!route) {
    return {
      allow: false,
      hole: {
        code: 'HX-ROUTE-UNKNOWN',
        reason: `Route not in DNA: ${host} ${method} ${path_template}`,
      },
    };
  }
  const ev = enforceViolation(route, req);
  if (ev) return { allow: false, hole: { code: ev.code, reason: ev.reason }, route };
  if (route.query_key_fingerprint != null) {
    const qSrc = req.query != null ? req.query : req.path;
    const qfp = queryKeyFingerprint(qSrc);
    if (qfp !== route.query_key_fingerprint) {
      return {
        allow: false,
        hole: {
          code: 'HX-QUERY-SCHEMA-DRIFT',
          reason: `Query names drifted on ${route.method} ${route.path_template}: got ${qfp || '(none)'}, expected ${route.query_key_fingerprint || '(none)'}`,
        },
        route,
      };
    }
  }
  if (route.request_key_fingerprint != null && route.request_key_fingerprint !== '') {
    const klass = contentClass(req.contentType);
    if (klass === 'json' || (req.body && typeof req.body === 'object')) {
      const fp = responseKeyFingerprint(req.body);
      if (fp == null || fp !== route.request_key_fingerprint) {
        return {
          allow: false,
          hole: {
            code: 'HX-REQUEST-SCHEMA-DRIFT',
            reason: `JSON request keys drifted on ${route.method} ${route.path_template}: got ${fp ?? '(none)'}, expected ${route.request_key_fingerprint}`,
          },
          route,
        };
      }
    }
  }
  const mv = mcpToolViolation(dna, req.body);
  if (mv) {
    return { allow: false, hole: { code: mv.code, reason: `${mv.reason} on ${route.method} ${route.path_template}` }, route };
  }
  const vd = valueDriftReason(route, req);
  if (vd) {
    return {
      allow: false,
      hole: { code: 'HX-VALUE-DRIFT', reason: `Declared value shape violated on ${route.method} ${route.path_template}: ${vd}` },
      route,
    };
  }
  return { allow: true, hole: null, route };
}

/**
 * Response-time check: status class, content class, JSON key fingerprint (fail-closed on certified json).
 * @param {DnaRoute} route
 * @param {{ contentType?: string, body?: unknown, status?: number }} res
 */
/** Tool names the model is asking to call in a response (OpenAI tool_calls, Anthropic tool_use). */
function responseToolCalls(body) {
  const out = [];
  const walk = (v, d) => {
    if (!v || typeof v !== 'object' || d > 6) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, d + 1));
    if (Array.isArray(v.tool_calls)) for (const c of v.tool_calls) out.push(c?.function?.name ?? c?.name);
    if (v.type === 'tool_use') out.push(v.name);
    for (const x of Object.values(v)) walk(x, d + 1);
  };
  walk(body, 0);
  return out;
}

function hasKeyDeep(v, names, d = 0) {
  if (!v || typeof v !== 'object' || d > 12) return null;
  for (const [k, x] of Object.entries(v)) {
    if (!Array.isArray(v) && names.includes(k)) return k;
    const hit = hasKeyDeep(x, names, d + 1);
    if (hit) return hit;
  }
  return null;
}

/**
 * Value scan: string values that (a) contain a marked secret from `ai.marked` (canary literals; not seeded from CWL yet),
 * or (b) embed a noleak field as `name: x` / `name=x` / `"name":` text (e.g. model prose or stringified JSON).
 * shortcut: an unmarked secret value under an innocuous key is undetectable; upgrade needs a CWL way to mark values.
 * Returns the noleak name, or "marked value" — never the value itself.
 */
function hasValueLeak(v, ai, d = 0) {
  const names = ai.noleak || [];
  const marked = ai.marked || [];
  if (typeof v === 'string') {
    if (marked.some((m) => m && v.includes(m))) return 'marked value';
    return names.find((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']?\\s*[:=]`).test(v)) || null;
  }
  if (!v || typeof v !== 'object' || d > 12) return null;
  for (const x of Object.values(v)) {
    const hit = hasValueLeak(x, ai, d + 1);
    if (hit) return hit;
  }
  return null;
}

/**
 * RFC 0047 ai.call on a response. Declared only (D3): `route.ai` comes from CWL.
 * HX-AI-TOOL: model asks for a tool outside the allowlist (or past its per-response max).
 * HX-AI-LEAK: a noleak field name appears as a key anywhere in the JSON. Holes name the field, never its value.
 */
function aiResponseViolation(route, res) {
  const ai = route.ai;
  if (!ai || typeof ai !== 'object') return null;
  const where = `${route.method} ${route.path_template}`;
  if (ai.unresolved) return { code: 'HX-AI-TOOL', reason: `AI declarations unresolved on ${where}` };
  const body = res.body;
  if (res.empty === true) return null; // zero bytes carry no tool call and no leaked field
  if (body == null || typeof body !== 'object') {
    // Cannot inspect: fail closed when a leak rule exists.
    return ai.noleak?.length ? { code: 'HX-AI-LEAK', reason: `AI response on ${where} not inspectable JSON` } : null;
  }
  const allow = new Map((ai.tools || []).map((t) => [t.name, t.max]));
  const used = new Map();
  for (const name of responseToolCalls(body)) {
    if (typeof name !== 'string' || !allow.has(name)) return { code: 'HX-AI-TOOL', reason: `Model tool not declared on ${where}: ${String(name)}` };
    used.set(name, (used.get(name) || 0) + 1);
    const max = allow.get(name);
    if (max != null && used.get(name) > max) return { code: 'HX-AI-TOOL', reason: `Model tool ${name} over max=${max} on ${where}` };
  }
  const leak = hasKeyDeep(body, ai.noleak || []) || hasValueLeak(body, ai);
  if (leak) return { code: 'HX-AI-LEAK', reason: `No-leak field ${leak} present in AI response on ${where}` };
  return null;
}

export function scoreResponse(route, res) {
  if (Array.isArray(route.status_classes) && route.status_classes.length > 0 && res.status != null) {
    const sc = Math.floor(Number(res.status) / 100) * 100;
    if (!route.status_classes.includes(sc)) {
      return {
        allow: false,
        hole: {
          code: 'HX-STATUS-DRIFT',
          reason: `Status class drifted on ${route.method} ${route.path_template}: got ${sc}, expected one of [${route.status_classes.join(',')}]`,
        },
      };
    }
  }

  // RFC-0034 overlay: only when the route carries declared purposes. Absent ⇒ unchanged (D5).
  // The hole names the cookie. It never includes the token or the rejected preference bytes.
  if (Array.isArray(route.cookie_purposes) && route.cookie_purposes.length) {
    const purpose = scoreCookiePurpose(route.cookie_purposes, res.setCookie);
    if (purpose) return purpose;
  }

  // Response surface is checked before the JSON short-circuit: the routes that mint sessions
  // and redirect are usually HTML, and they are the ones worth certifying.
  if (Array.isArray(route.set_cookie_names)) {
    const seen = setCookieNames(res.setCookie);
    const uncertified = seen.filter((n) => !route.set_cookie_names.includes(n));
    if (uncertified.length) {
      return {
        allow: false,
        hole: {
          code: 'HX-COOKIE-DRIFT',
          reason: `Uncertified cookie on ${route.method} ${route.path_template}: set [${uncertified.join(',')}], certified [${route.set_cookie_names.join(',') || 'none'}]`,
        },
      };
    }
  }

  if (Array.isArray(route.redirect_targets)) {
    const target = redirectTarget(res.location, res.host);
    if (target && !route.redirect_targets.includes(target)) {
      return {
        allow: false,
        hole: {
          code: 'HX-REDIRECT-DRIFT',
          reason: `Uncertified redirect on ${route.method} ${route.path_template}: to ${target}, certified [${route.redirect_targets.join(',') || 'none'}]`,
        },
      };
    }
  }

  const aiv = aiResponseViolation(route, res);
  if (aiv) return { allow: false, hole: aiv };

  const klass = contentClass(res.contentType);
  if (klass !== 'json' && route.content_class !== 'json') {
    return { allow: true, hole: null };
  }

  if (route.content_class === 'json') {
    if (klass !== 'json') {
      return {
        allow: false,
        hole: {
          code: 'HX-CONTENT-CLASS-DRIFT',
          reason: `Content class drifted on ${route.method} ${route.path_template}: got ${klass}, expected json`,
        },
      };
    }
    if (route.response_key_fingerprint != null) {
      const fp = responseKeyFingerprint(res.body);
      if (fp == null || fp !== route.response_key_fingerprint) {
        return {
          allow: false,
          hole: {
            code: 'HX-SCHEMA-DRIFT',
            reason: `JSON keys drifted on ${route.method} ${route.path_template}: got ${fp ?? '(none/unparseable)'}, expected ${route.response_key_fingerprint}`,
          },
        };
      }
    }
  }
  return { allow: true, hole: null };
}

/** @deprecated use scoreRequest + scoreResponse */
export function scoreObservation(dna, obs) {
  const req = scoreRequest(dna, obs);
  if (!req.allow) return req;
  return scoreResponse(req.route, obs);
}

/**
 * Canonical JSON for signing — omit signature block; deep-sorted keys.
 * @param {AppDna & { signature?: object }} dna
 */
export function dnaSigningPayload(dna) {
  const { signature: _sig, ...rest } = dna || {};
  return stableStringify(rest);
}

/**
 * SHA-256 of the signing payload (used as parent_hash lineage).
 * @param {AppDna} dna
 * @returns {string} hex digest
 */
export function hashDna(dna) {
  return crypto.createHash('sha256').update(dnaSigningPayload(dna)).digest('hex');
}

/**
 * Verify child.parent_hash === hashDna(parent).
 * @param {AppDna} child
 * @param {AppDna} parent
 */
export function verifyParentChain(child, parent) {
  if (!parent) {
    return {
      ok: false,
      hole: { code: 'HX-DNA-PARENT', reason: 'Parent DNA required for chain verify' },
    };
  }
  const expected = hashDna(parent);
  const got = child?.parent_hash;
  if (!got) {
    return {
      ok: false,
      hole: { code: 'HX-DNA-PARENT', reason: 'Child missing parent_hash' },
    };
  }
  if (String(got) !== expected) {
    return {
      ok: false,
      hole: {
        code: 'HX-DNA-PARENT',
        reason: 'parent_hash does not match parent certificate',
      },
    };
  }
  return { ok: true, parent_hash: expected };
}

/**
 * Promote a draft to certified DNA (optional lineage + sign).
 * @param {AppDna} draft
 * @param {{
 *   from?: AppDna|null,
 *   sign?: Parameters<typeof signDna>[1]|null,
 * }} [opts]
 * @returns {{ dna: AppDna, diff: ReturnType<typeof diffDna>|null }}
 */
export function promoteDna(draft, opts = {}) {
  const from = opts.from || null;
  /** @type {AppDna} */
  let dna = {
    ...draft,
    mode: 'certified',
    created_at: new Date().toISOString(),
    parent_hash: from ? hashDna(from) : draft.parent_hash ?? null,
  };
  delete dna.signature;

  const diff = from ? diffDna(from, { ...draft, mode: draft.mode || 'draft' }) : null;

  if (opts.sign) {
    dna = signDna(dna, opts.sign);
  }
  return { dna, diff };
}

/** Supported DNA signature algorithms. */
export const DNA_SIG_ALGS = Object.freeze(['hmac-sha256', 'ed25519']);

/** PKCS8 prefix for raw 32-byte Ed25519 seed → DER private key. */
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
/** SPKI prefix for raw 32-byte Ed25519 public key → DER. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/**
 * Parse Ed25519 key material: PEM, DER, or raw 32-byte (hex / base64 / Buffer).
 * @param {string|Buffer|crypto.KeyObject} material
 * @param {'private'|'public'} kind
 * @returns {crypto.KeyObject}
 */
export function loadEd25519Key(material, kind = 'private') {
  if (material && typeof material === 'object' && typeof material.type === 'string' && material.asymmetricKeyType) {
    return material;
  }
  const raw = normalizeKeyBytes(material);
  if (!raw || !raw.length) throw new Error(`ed25519 ${kind} key material required`);

  const asPem = raw.toString('utf8');
  if (asPem.includes('BEGIN')) {
    return kind === 'public' ? crypto.createPublicKey(asPem) : crypto.createPrivateKey(asPem);
  }

  if (raw.length === 32) {
    if (kind === 'public') {
      return crypto.createPublicKey({
        key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
        format: 'der',
        type: 'spki',
      });
    }
    return crypto.createPrivateKey({
      key: Buffer.concat([ED25519_PKCS8_PREFIX, raw]),
      format: 'der',
      type: 'pkcs8',
    });
  }

  // Full DER (PKCS8 / SPKI)
  try {
    if (kind === 'public') {
      return crypto.createPublicKey({ key: raw, format: 'der', type: 'spki' });
    }
    return crypto.createPrivateKey({ key: raw, format: 'der', type: 'pkcs8' });
  } catch (err) {
    throw new Error(`Invalid ed25519 ${kind} key: ${err.message || err}`);
  }
}

/**
 * @returns {{ privateKey: crypto.KeyObject, publicKey: crypto.KeyObject, privatePem: string, publicPem: string }}
 */
export function generateEd25519KeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return {
    privateKey,
    publicKey,
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }),
  };
}

function normalizeKeyBytes(material) {
  if (material == null) return null;
  if (Buffer.isBuffer(material)) return material;
  const s = String(material).trim();
  if (!s) return null;
  if (s.includes('BEGIN')) return Buffer.from(s, 'utf8');
  // hex (64 chars = 32 bytes raw; longer = DER)
  if (/^[0-9a-fA-F]+$/.test(s) && s.length % 2 === 0) {
    return Buffer.from(s, 'hex');
  }
  // base64
  try {
    const b = Buffer.from(s, 'base64');
    if (b.length === 32 || b.length === 48 || b.length === 44) return b;
  } catch {
    /* fall through */
  }
  return Buffer.from(s, 'utf8');
}

function resolveSignAlg(opts) {
  const alg = String(opts?.alg || 'hmac-sha256').toLowerCase();
  if (!DNA_SIG_ALGS.includes(alg)) {
    throw new Error(`Unsupported signature alg: ${alg}`);
  }
  return alg;
}

/**
 * Sign a certified DNA certificate (HMAC-SHA256 or Ed25519).
 * @param {AppDna} dna
 * @param {{
 *   alg?: 'hmac-sha256'|'ed25519',
 *   secret?: string|Buffer,
 *   privateKey?: string|Buffer|crypto.KeyObject,
 *   key?: string|Buffer,
 *   key_id?: string,
 * }} opts
 */
export function signDna(dna, opts) {
  const alg = resolveSignAlg(opts || {});
  const keyId = opts.key_id || 'default';
  const body = { ...dna, mode: dna.mode || 'certified' };
  delete body.signature;
  const payload = stableStringify(body);

  if (alg === 'ed25519') {
    const material = opts.privateKey ?? opts.key ?? opts.secret;
    if (!material) throw new Error('signDna ed25519 requires privateKey (or key/secret)');
    const priv = loadEd25519Key(material, 'private');
    const value = crypto.sign(null, Buffer.from(payload, 'utf8'), priv).toString('hex');
    return {
      ...body,
      signature: { alg: 'ed25519', key_id: keyId, value },
    };
  }

  const secret = opts.secret ?? opts.key;
  if (!secret) throw new Error('signDna requires secret');
  const value = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return {
    ...body,
    signature: {
      alg: 'hmac-sha256',
      key_id: keyId,
      value,
    },
  };
}

/**
 * Verify DNA signature. Unsigned DNA returns { ok: true, unsigned: true }.
 * HMAC uses `secret`; Ed25519 uses `publicKey` (or privateKey / secret as PEM/raw).
 * @param {AppDna & { signature?: { alg?: string, key_id?: string, value?: string } }} dna
 * @param {{
 *   secret?: string|Buffer,
 *   publicKey?: string|Buffer|crypto.KeyObject,
 *   privateKey?: string|Buffer|crypto.KeyObject,
 *   key?: string|Buffer,
 *   key_id?: string,
 *   require?: boolean,
 * }} opts
 */
export function verifyDna(dna, opts = {}) {
  const sig = dna?.signature;
  if (!sig || !sig.value) {
    if (opts.require) {
      return {
        ok: false,
        hole: { code: 'HX-DNA-UNSIGNED', reason: 'Certified DNA requires signature' },
      };
    }
    return { ok: true, unsigned: true };
  }

  const alg = String(sig.alg || 'hmac-sha256').toLowerCase();
  if (!DNA_SIG_ALGS.includes(alg)) {
    return {
      ok: false,
      hole: { code: 'HX-DNA-ALG', reason: `Unsupported signature alg: ${sig.alg}` },
    };
  }

  if (opts.key_id && sig.key_id && opts.key_id !== sig.key_id) {
    return {
      ok: false,
      hole: {
        code: 'HX-DNA-KEY-ID',
        reason: `key_id mismatch: got ${sig.key_id}, expected ${opts.key_id}`,
      },
    };
  }

  const { signature: _s, ...rest } = dna;
  const payload = stableStringify(rest);

  if (alg === 'ed25519') {
    const material = opts.publicKey ?? opts.privateKey ?? opts.key ?? opts.secret;
    if (!material) {
      return {
        ok: false,
        hole: { code: 'HX-DNA-KEY-MISSING', reason: 'DNA is signed but no public key provided' },
      };
    }
    let pub;
    try {
      if (opts.publicKey) {
        pub = loadEd25519Key(opts.publicKey, 'public');
      } else if (opts.privateKey) {
        pub = crypto.createPublicKey(loadEd25519Key(opts.privateKey, 'private'));
      } else {
        // Auto: PEM public, PEM private, or raw 32-byte public
        const text = Buffer.isBuffer(material) ? material.toString('utf8') : String(material);
        if (text.includes('BEGIN PUBLIC KEY')) {
          pub = loadEd25519Key(material, 'public');
        } else if (text.includes('BEGIN PRIVATE KEY')) {
          pub = crypto.createPublicKey(loadEd25519Key(material, 'private'));
        } else {
          const bytes = normalizeKeyBytes(material);
          if (bytes && bytes.length === 32) {
            pub = loadEd25519Key(bytes, 'public');
          } else {
            try {
              pub = loadEd25519Key(material, 'public');
            } catch {
              pub = crypto.createPublicKey(loadEd25519Key(material, 'private'));
            }
          }
        }
      }
    } catch (err) {
      return {
        ok: false,
        hole: {
          code: 'HX-DNA-KEY-MISSING',
          reason: `Invalid ed25519 key: ${err.message || err}`,
        },
      };
    }
    let sigBuf;
    try {
      sigBuf = Buffer.from(String(sig.value), 'hex');
    } catch {
      sigBuf = Buffer.alloc(0);
    }
    if (sigBuf.length !== 64) {
      return {
        ok: false,
        hole: { code: 'HX-DNA-BAD-SIG', reason: 'DNA signature verification failed' },
      };
    }
    const ok = crypto.verify(null, Buffer.from(payload, 'utf8'), pub, sigBuf);
    if (!ok) {
      return {
        ok: false,
        hole: { code: 'HX-DNA-BAD-SIG', reason: 'DNA signature verification failed' },
      };
    }
    return { ok: true, unsigned: false, key_id: sig.key_id || 'default', alg: 'ed25519' };
  }

  // hmac-sha256
  const secret = opts.secret ?? opts.key;
  if (!secret) {
    return {
      ok: false,
      hole: { code: 'HX-DNA-KEY-MISSING', reason: 'DNA is signed but no secret provided' },
    };
  }
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const a = Buffer.from(String(sig.value), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return {
      ok: false,
      hole: { code: 'HX-DNA-BAD-SIG', reason: 'DNA signature verification failed' },
    };
  }
  return { ok: true, unsigned: false, key_id: sig.key_id || 'default', alg: 'hmac-sha256' };
}

/**
 * Operator coverage report from DNA (and optional observation count).
 * @param {AppDna|null|undefined} dna
 * @param {{ observations?: number, shadowHoles?: number }} [extra]
 */
export function reportDna(dna, extra = {}) {
  const routes = Array.isArray(dna?.routes) ? dna.routes : [];
  const byClass = { json: 0, html: 0, other: 0 };
  let withRequestFp = 0;
  let withQueryFp = 0;
  let withResponseFp = 0;
  for (const r of routes) {
    const c = r.content_class || 'other';
    byClass[c] = (byClass[c] || 0) + 1;
    if (r.response_key_fingerprint) withResponseFp += 1;
    if (r.request_key_fingerprint) withRequestFp += 1;
    if (r.query_key_fingerprint != null && r.query_key_fingerprint !== '') withQueryFp += 1;
  }
  const signed = Boolean(dna?.signature?.value);
  const mode = dna?.mode || null;
  let next = 'learn';
  if (routes.length === 0) next = 'learn';
  else if (mode !== 'certified') next = 'promote';
  else next = 'shadow';

  return {
    kind: 'helix.report',
    app_id: dna?.app_id || null,
    mode,
    signed,
    routes: routes.length,
    by_content_class: byClass,
    fingerprints: {
      response: withResponseFp,
      request: withRequestFp,
      query_named: withQueryFp,
    },
    observations: extra.observations ?? null,
    shadow_holes: extra.shadowHoles ?? null,
    next_step: next,
    product_bar:
      routes.length >= 3 && mode === 'certified'
        ? 'ready_for_shadow'
        : routes.length >= 1
          ? 'thin_dna_continue_learn_or_promote'
          : 'no_dna_keep_learning',
  };
}

/**
 * Gate before flipping modes. Exit semantics for CLI: ok → 0, not ready → 2.
 * @param {'shadow'|'enforce'} target
 * @param {AppDna|null|undefined} dna
 * @param {{ minRoutes?: number, requireSigned?: boolean, shadowHoles?: number, maxShadowHoles?: number,
 *   highShadowHoles?: number, maxHighShadowHoles?: number,
 *   shadowLogMissing?: boolean,
 *   dnaBind?: { ok: boolean, skipped?: boolean, holes?: { code: string, reason: string }[], checked?: number }|null }} [opts]
 */
export function assessReadiness(target, dna, opts = {}) {
  const minRoutes = opts.minRoutes != null ? Number(opts.minRoutes) : target === 'enforce' ? 3 : 1;
  const requireSigned = Boolean(opts.requireSigned);
  const maxShadowHoles = opts.maxShadowHoles != null ? Number(opts.maxShadowHoles) : Infinity;
  const shadowHoles = opts.shadowHoles != null ? Number(opts.shadowHoles) : null;
  const highShadowHoles = opts.highShadowHoles != null ? Number(opts.highShadowHoles) : null;
  // Credential-surface drift is never "tolerated noise" — default budget is zero.
  const maxHighShadowHoles =
    opts.maxHighShadowHoles != null ? Number(opts.maxHighShadowHoles) : 0;
  const checks = [];
  const fail = (id, reason) => {
    checks.push({ id, ok: false, reason });
  };
  const pass = (id, detail) => {
    checks.push({ id, ok: true, detail });
  };

  if (!dna || !Array.isArray(dna.routes)) {
    fail('dna_present', 'No DNA loaded');
  } else {
    pass('dna_present', `${dna.routes.length} routes`);
    if (dna.mode !== 'certified') fail('certified', `mode=${dna.mode}`);
    else pass('certified', 'certified');
    if (dna.routes.length < minRoutes) {
      fail('min_routes', `have ${dna.routes.length}, need >= ${minRoutes}`);
    } else {
      pass('min_routes', `${dna.routes.length} >= ${minRoutes}`);
    }
    if (requireSigned) {
      if (!dna.signature?.value) fail('signed', 'HELIX_DNA_REQUIRE / --require-signed but DNA unsigned');
      else pass('signed', dna.signature.alg || 'signed');
    } else {
      pass('signed', dna.signature?.value ? dna.signature.alg : 'optional_unsigned_ok');
    }
  }

  // A named soak log that is not on disk is not a clean soak (same honesty as helix triage).
  if (target === 'enforce' && opts.shadowLogMissing) {
    fail(
      'shadow_log_present',
      'shadow log path is missing — a soak with no log is not a clean soak',
    );
  }

  if (target === 'enforce' && shadowHoles != null && !opts.shadowLogMissing) {
    if (shadowHoles > maxShadowHoles) {
      fail('shadow_clean', `${shadowHoles} shadow holes > max ${maxShadowHoles}`);
    } else {
      pass('shadow_clean', `${shadowHoles} <= ${maxShadowHoles}`);
    }
  }

  if (target === 'enforce' && highShadowHoles != null && !opts.shadowLogMissing) {
    if (highShadowHoles > maxHighShadowHoles) {
      fail(
        'shadow_clean_credential',
        `${highShadowHoles} shadow holes on credential surfaces > max ${maxHighShadowHoles} — explain login/session drift before enforce`,
      );
    } else {
      pass('shadow_clean_credential', `${highShadowHoles} <= ${maxHighShadowHoles}`);
    }
  }

  // Optional DNA-bind overlay: when present and match-live, ready must see the same digests enforce will.
  if (target === 'enforce' && opts.dnaBind && !opts.dnaBind.skipped) {
    if (!opts.dnaBind.ok) {
      const why =
        Array.isArray(opts.dnaBind.holes) && opts.dnaBind.holes.length
          ? opts.dnaBind.holes.map((h) => h.code).join(', ')
          : 'HX-DNA-BIND';
      fail('dna_bind', `genome DNA bind failed before enforce (${why})`);
    } else {
      pass('dna_bind', `${opts.dnaBind.checked || 0} match-live cell(s) ok`);
    }
  }

  const ok = checks.every((c) => c.ok);
  return {
    kind: 'helix.ready',
    target,
    ok,
    checks,
    advice: ok
      ? target === 'shadow'
        ? 'Set MODE=shadow; watch SIEM_LOG / SHADOW_LOG; then helix ready --target enforce'
        : 'Set MODE=enforce; keep DNA signed if required; POST /__helix/reload after promote'
      : 'Stay in learn/shadow until checks pass — see docs/MODES.md and docs/PRODUCT.md',
  };
}

/**
 * Ops severity overlay — which certified routes are credential surfaces.
 *
 * Deliberately NOT part of `app-dna-v1`: the certificate stays identity only, so promote /
 * sign / enforce are unchanged. Drift at a login surface is louder than drift at a brochure
 * page, and that judgement is an operator overlay, not certified content.
 *
 * Absent overlay ⇒ every hole is `normal` (D5: DNA alone still protects).
 */
export const HOLE_SEVERITIES = Object.freeze(['normal', 'high']);

/**
 * @param {string} filePath
 * @returns {{ routes: object[] }|null}
 */
/**
 * Refuse a Set-Cookie whose name is not session, csrf, or an enumerated preference,
 * and a preference value outside the declared class list (RFC-0034).
 * @param {Array<{ name: string, purpose: string, values?: string[] }>} purposes
 * @param {string|string[]|undefined|null} setCookie
 * @returns {{ allow: false, hole: { code: string, reason: string } }|null}
 */
export function scoreCookiePurpose(purposes, setCookie) {
  if (!Array.isArray(purposes) || !purposes.length) return null;
  /** @type {Map<string, { name: string, purpose: string, values?: string[] }>} */
  const byName = new Map();
  for (const p of purposes) {
    if (!p?.name) continue;
    if (p.purpose !== 'session' && p.purpose !== 'csrf' && p.purpose !== 'preference') continue;
    byName.set(String(p.name), p);
  }
  if (!byName.size) return null;
  const list = !setCookie ? [] : Array.isArray(setCookie) ? setCookie : [setCookie];
  /** @type {string[]} */
  const unknown = [];
  /** @type {string[]} */
  const outside = [];
  for (const raw of list) {
    const first = String(raw || '').split(';')[0];
    const eq = first.indexOf('=');
    const name = (eq >= 0 ? first.slice(0, eq) : first).trim();
    if (!name) continue;
    const spec = byName.get(name);
    if (!spec) {
      unknown.push(name);
      continue;
    }
    if (spec.purpose !== 'preference') continue;
    const value = (eq >= 0 ? first.slice(eq + 1) : '').trim().toLowerCase();
    const allowed = (spec.values || []).map((v) => String(v).toLowerCase());
    if (!allowed.includes(value)) outside.push(name);
  }
  if (unknown.length) {
    return {
      allow: false,
      hole: {
        code: 'HX-COOKIE-PURPOSE',
        reason: `Cookie name is not session, csrf, or an enumerated preference: [${[...new Set(unknown)].join(',')}]`,
      },
    };
  }
  if (outside.length) {
    return {
      allow: false,
      hole: {
        code: 'HX-COOKIE-PURPOSE',
        reason: `Preference cookie outside its declared class: [${[...new Set(outside)].join(',')}]`,
      },
    };
  }
  return null;
}

export function loadSensitivityMap(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return Array.isArray(doc?.routes) ? doc : null;
}

/** SRI algorithms accepted for DNA certificate fingerprints (RFC-0043). */
export const DNA_BIND_ALGS = Object.freeze(['sha384', 'sha512']);

/**
 * Canonical bytes of a DNA certificate for SRI fingerprinting.
 * Same payload the signature covers — pretty-print and the signature block do not churn the digest.
 * @param {object} dna
 * @returns {Buffer}
 */
export function dnaArtifactBytes(dna) {
  return Buffer.from(dnaSigningPayload(dna), 'utf8');
}

/**
 * SRI digest (`sha384-<base64>` / `sha512-<base64>`). Helix computes; CWL only declares.
 * @param {string|Buffer} data
 * @param {'sha384'|'sha512'} [alg]
 */
export function sriFingerprint(data, alg = 'sha384') {
  const normalized = String(alg || 'sha384').toLowerCase();
  if (!DNA_BIND_ALGS.includes(normalized)) {
    throw new Error(`DNA bind alg must be sha384 or sha512, got ${alg}`);
  }
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  return `${normalized}-${crypto.createHash(normalized).update(buf).digest('base64')}`;
}

/**
 * Strong fingerprints of a DNA certificate (sha384 + sha512 by default).
 * @param {object} dna
 * @param {string[]} [algs]
 * @returns {string[]}
 */
export function fingerprintDna(dna, algs = ['sha384', 'sha512']) {
  const bytes = dnaArtifactBytes(dna);
  return algs.map((alg) => sriFingerprint(bytes, alg));
}

/**
 * Ops DNA-bind overlay (RFC-0042–0045). Absent file ⇒ no bind check (D5).
 * @param {string} filePath
 */
export function loadDnaBindMap(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!doc || typeof doc !== 'object') return null;
  if (doc.kind && doc.kind !== 'chrysalis.helix.dna-bind') return null;
  return doc;
}

/**
 * Resolve the bind that applies to one request. Route overrides merge over module.
 * @param {object|null} bind
 * @param {{ method?: string, path?: string, path_template?: string, host?: string }} req
 * @returns {object|null} active bind cell, or null when this request is not match-live
 */
export function dnaBindForRequest(bind, req) {
  if (!bind || typeof bind !== 'object') return null;
  const method = String(req?.method || 'GET').toUpperCase();
  const template = req?.path_template || pathTemplate(req?.path);
  const host = String(req?.host || 'default').toLowerCase();
  const routes = Array.isArray(bind.routes) ? bind.routes : [];
  const hit = routes.find((r) => {
    if (String(r.method || 'GET').toUpperCase() !== method) return false;
    if (String(r.path_template) !== String(template)) return false;
    const rHost = String(r.host || 'default').toLowerCase();
    return rHost === 'default' || rHost === host;
  });
  if (hit) {
    const proofs = Array.isArray(bind.proofs) ? bind.proofs : [];
    const named =
      hit.proof && proofs.length
        ? proofs.find((p) => p && p.name === hit.proof)
        : null;
    const cell = {
      ...(bind.module || {}),
      ...(named || {}),
      ...hit,
      match_live: hit.match_live !== false && (hit.match_live || named?.match_live || bind.module?.match_live),
    };
    return cell.match_live ? cell : null;
  }
  if (bind.module?.match_live) return { ...bind.module };
  return null;
}

/**
 * Verify a DNA bind cell against the live certificate.
 *
 * Helix computes digests — CWL only declared them. Witness fetch is optional and
 * injected (`opts.fetchWitness`) so labs never need a network.
 *
 * @param {object|null} cell bind cell from `dnaBindForRequest` or `bind.module`
 * @param {{
 *   dna?: object|null,
 *   lineageDna?: object|null,
 *   bankDir?: string|null,
 *   fetchWitness?: ((url: string) => Promise<{ status: number, body: string }>)|null,
 *   skipWitness?: boolean,
 * }} [opts]
 * @returns {Promise<{
 *   ok: boolean,
 *   skipped: boolean,
 *   digests: string[],
 *   matched: string[],
 *   quorum: number,
 *   holes: { code: string, reason: string }[],
 *   witness?: { ok: boolean, status?: number }|null,
 * }>}
 */
export async function verifyDnaBind(cell, opts = {}) {
  const empty = {
    ok: true,
    skipped: true,
    digests: [],
    matched: [],
    quorum: 0,
    holes: [],
    witness: null,
  };
  if (!cell || !cell.match_live) return empty;
  if (!opts.dna || typeof opts.dna !== 'object') {
    return {
      ...empty,
      skipped: false,
      ok: false,
      holes: [{ code: 'HX-DNA-BIND', reason: 'match live requires a loaded DNA certificate' }],
    };
  }

  const digests = fingerprintDna(opts.dna);
  /** @type {string[]} */
  let declared = [];
  if (Array.isArray(cell.fingerprints) && cell.fingerprints.length) {
    declared = cell.fingerprints.filter((s) => typeof s === 'string' && s);
  } else if (typeof cell.fingerprint === 'string' && cell.fingerprint) {
    declared = [cell.fingerprint];
  }

  /** @type {{ code: string, reason: string }[]} */
  const holes = [];
  if (!declared.length) {
    holes.push({
      code: 'HX-DNA-BIND',
      reason: 'match live declared without a strong DNA fingerprint',
    });
  }

  const matched = declared.filter((fp) => digests.includes(fp));
  const quorum =
    typeof cell.quorum === 'number' && Number.isInteger(cell.quorum) && cell.quorum > 0
      ? cell.quorum
      : declared.length
        ? 1
        : 0;

  if (declared.length && matched.length < quorum) {
    holes.push({
      code: 'HX-DNA-QUORUM',
      reason: `DNA bind matched ${matched.length}/${declared.length} fingerprints; need quorum ${quorum}`,
    });
  }

  if (typeof cell.supersedes === 'string' && cell.supersedes) {
    if (!opts.lineageDna) {
      holes.push({
        code: 'HX-DNA-SUPERSEDES',
        reason: 'dna supersedes declared but no lineage certificate was provided to prove succession',
      });
    } else {
      const prior = fingerprintDna(opts.lineageDna);
      if (!prior.includes(cell.supersedes)) {
        holes.push({
          code: 'HX-DNA-SUPERSEDES',
          reason: 'lineage certificate does not carry the superseded fingerprint',
        });
      }
    }
  }

  if (cell.match_bank && (cell.bank || opts.bankDir)) {
    const dir = opts.bankDir || cell.bank;
    if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      holes.push({
        code: 'HX-DNA-BANK',
        reason: `match bank requires a readable bank directory (got ${dir || 'none'})`,
      });
    } else {
      const bankHits = [];
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.json')) continue;
        try {
          const doc = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
          const fps = fingerprintDna(doc);
          if (fps.some((fp) => digests.includes(fp) || declared.includes(fp))) bankHits.push(name);
        } catch {
          /* skip junk */
        }
      }
      // Live DNA itself must appear in the bank (by digest), or a declared fingerprint must.
      const liveInBank = bankHits.length > 0;
      if (!liveInBank) {
        holes.push({
          code: 'HX-DNA-BANK',
          reason: 'live DNA digest not found in the declared bank',
        });
      }
    }
  }

  let witness = null;
  if (typeof cell.witness === 'string' && cell.witness && !opts.skipWitness) {
    const fetchFn = opts.fetchWitness;
    if (typeof fetchFn !== 'function') {
      holes.push({
        code: 'HX-DNA-WITNESS',
        reason: 'dna witness declared but no fetchWitness was configured',
      });
      witness = { ok: false };
    } else {
      try {
        const res = await fetchFn(cell.witness);
        const body = String(res?.body || '');
        const attested =
          Number(res?.status) === 200 &&
          (declared.some((fp) => body.includes(fp)) || digests.some((fp) => body.includes(fp)));
        witness = { ok: attested, status: Number(res?.status) || 0 };
        if (!attested) {
          holes.push({
            code: 'HX-DNA-WITNESS',
            reason: `witness ${cell.witness} did not attest a declared fingerprint`,
          });
        }
      } catch (err) {
        witness = { ok: false };
        holes.push({
          code: 'HX-DNA-WITNESS',
          reason: `witness fetch failed: ${err?.message || err}`,
        });
      }
    }
  }

  return {
    ok: holes.length === 0,
    skipped: false,
    digests,
    matched,
    quorum,
    holes,
    witness,
  };
}

/**
 * Verify every match-live cell in a DNA-bind overlay (module, proofs, routes).
 * Absent overlay or no match-live cells ⇒ skipped (D5).
 *
 * @param {object|null} bind
 * @param {Parameters<typeof verifyDnaBind>[1]} [opts]
 */
export async function verifyDnaBindMap(bind, opts = {}) {
  if (!bind || typeof bind !== 'object') {
    return { ok: true, skipped: true, holes: [], checked: 0 };
  }
  /** @type {object[]} */
  const cells = [];
  if (bind.module?.match_live) cells.push({ ...bind.module });
  for (const p of Array.isArray(bind.proofs) ? bind.proofs : []) {
    if (p?.match_live) cells.push({ ...(bind.module || {}), ...p });
  }
  for (const r of Array.isArray(bind.routes) ? bind.routes : []) {
    if (!r) continue;
    const cell = dnaBindForRequest(bind, {
      method: r.method,
      path_template: r.path_template,
      host: r.host,
    });
    if (cell) cells.push(cell);
  }
  if (!cells.length) return { ok: true, skipped: true, holes: [], checked: 0 };

  /** @type {{ code: string, reason: string }[]} */
  const holes = [];
  for (const cell of cells) {
    const result = await verifyDnaBind(cell, opts);
    if (!result.ok && Array.isArray(result.holes)) holes.push(...result.holes);
  }
  return { ok: holes.length === 0, skipped: false, holes, checked: cells.length };
}

/**
 * Ensure a soak log path exists on disk (empty file is fine — missing is not).
 * @param {string} filePath
 */
export function ensureShadowLog(filePath) {
  if (!filePath) return false;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, '', 'utf8');
  return true;
}

/**
 * Optional RFC-0034 overlay. Absent file ⇒ no purpose check.
 * @param {string} filePath
 * @returns {{ routes: object[] }|null}
 */
export function loadCookiePurposeMap(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return Array.isArray(doc?.routes) ? doc : null;
}

/**
 * @param {{ routes?: object[] }|null} map
 * @param {{ method?: string, path_template?: string, host?: string }} route
 * @returns {object[]|null}
 */
export function cookiePurposesForRoute(map, route) {
  if (!map || !Array.isArray(map.routes) || !route) return null;
  const method = String(route.method || 'GET').toUpperCase();
  const path = String(route.path_template || '');
  const host = String(route.host || 'default');
  const hit = map.routes.find(
    (r) =>
      String(r.method || 'GET').toUpperCase() === method &&
      String(r.path_template || '') === path &&
      String(r.host || 'default') === host,
  );
  return Array.isArray(hit?.purposes) && hit.purposes.length ? hit.purposes : null;
}

/**
 * Severity for one request shape against the overlay.
 * @param {{ routes?: object[] }|null} sensitivity
 * @param {{ method?: string, path?: string, path_template?: string, host?: string }} req
 */
export function severityForRoute(sensitivity, req) {
  const routes = Array.isArray(sensitivity?.routes) ? sensitivity.routes : null;
  if (!routes) return { severity: 'normal', sensitivity: null };
  const method = String(req.method || 'GET').toUpperCase();
  const template = req.path_template || pathTemplate(req.path);
  const host = String(req.host || 'default').toLowerCase();
  const hit = routes.find((r) => {
    if (String(r.method || '').toUpperCase() !== method) return false;
    if (String(r.path_template) !== String(template)) return false;
    const rHost = String(r.host || 'default').toLowerCase();
    return rHost === 'default' || rHost === host;
  });
  if (!hit) return { severity: 'normal', sensitivity: null };
  return {
    severity: hit.severity && HOLE_SEVERITIES.includes(hit.severity) ? hit.severity : 'high',
    sensitivity: hit.sensitivity || 'credential',
    effects: hit.effects || [],
  };
}

/**
 * Count helix.hole events from NDJSON text, lines, or objects.
 * @param {string|string[]|object[]} input
 */
export function countShadowHoleEvents(input) {
  let lines = [];
  if (typeof input === 'string') {
    lines = input
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  } else if (Array.isArray(input)) {
    lines = input;
  }
  const byCode = {};
  const bySeverity = {};
  let count = 0;
  let high = 0;
  for (const row of lines) {
    let obj = row;
    if (typeof row === 'string') {
      try {
        obj = JSON.parse(row);
      } catch {
        continue;
      }
    }
    if (!obj || typeof obj !== 'object') continue;
    if (obj.kind === 'helix.hole' || obj.hole?.code) {
      count += 1;
      const code = obj.hole?.code || 'UNKNOWN';
      byCode[code] = (byCode[code] || 0) + 1;
      const sev = obj.severity || 'normal';
      bySeverity[sev] = (bySeverity[sev] || 0) + 1;
      if (sev === 'high') high += 1;
    }
  }
  return { count, byCode, bySeverity, high, missing: false };
}

/**
 * Count helix.hole events in a shadow/SIEM NDJSON file.
 * @param {string} filePath
 */
export function countShadowHoles(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { count: 0, byCode: {}, bySeverity: {}, high: 0, missing: true };
  }
  return countShadowHoleEvents(fs.readFileSync(filePath, 'utf8'));
}

/** A surface nobody certified. Either the app grew or someone is probing. */
const TRIAGE_NEW_SURFACE_CODES = new Set(['HX-ROUTE-UNKNOWN']);
/** A certified surface whose shape moved. Re-learn or fix the app — never blind-certify. */
const TRIAGE_DRIFT_CODES = new Set([
  'HX-SCHEMA-DRIFT',
  'HX-REQUEST-SCHEMA-DRIFT',
  'HX-QUERY-SCHEMA-DRIFT',
  'HX-VALUE-DRIFT',
  'HX-AI-TOOL',
  'HX-STATUS-DRIFT',
  'HX-CONTENT-CLASS-DRIFT',
  'HX-COOKIE-DRIFT',
  'HX-REDIRECT-DRIFT',
]);

function triageClass(code, inDna, pathKnown) {
  if (TRIAGE_DRIFT_CODES.has(code)) return 'certified_surface_drift';
  if (TRIAGE_NEW_SURFACE_CODES.has(code)) {
    if (inDna) return 'certified_surface_drift';
    // Same path, method nobody certified: a POST at a read-only surface reads very
    // differently from a path the app never had, so it does not get the same bucket.
    return pathKnown ? 'new_method_on_known_path' : 'new_surface';
  }
  return 'policy';
}

/**
 * Digest a shadow/SIEM NDJSON log into reviewable groups.
 *
 * A soak produces one line per hole; an operator needs surfaces, not lines. Grouping by
 * path template collapses per-request noise (hashed bundles, id paths) into the handful of
 * shapes a human can actually decide on.
 *
 * Deliberately proposes no DNA: hole events record what was *refused*, not the response
 * shape a route would need, so certifying from them would be inventing coverage. The honest
 * next step for a real new surface is another learn pass.
 *
 * @param {string|string[]|object[]} input NDJSON text, lines, or parsed events
 * @param {{ dna?: object|null, since?: string, until?: string, samples?: number }} [opts]
 */
export function triageShadowLog(input, opts = {}) {
  let rows = [];
  if (typeof input === 'string') {
    rows = input
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  } else if (Array.isArray(input)) {
    rows = input;
  }
  const maxSamples = opts.samples != null ? Number(opts.samples) : 3;
  const since = opts.since ? Date.parse(opts.since) : null;
  const until = opts.until ? Date.parse(opts.until) : null;
  const dnaRoutes = Array.isArray(opts.dna?.routes) ? opts.dna.routes : null;

  const groups = new Map();
  let events = 0;
  let skipped = 0;
  let windowed = 0;
  let firstSeen = null;
  let lastSeen = null;

  for (const row of rows) {
    let obj = row;
    if (typeof row === 'string') {
      try {
        obj = JSON.parse(row);
      } catch {
        skipped += 1;
        continue;
      }
    }
    if (!obj || typeof obj !== 'object') {
      skipped += 1;
      continue;
    }
    if (obj.kind !== 'helix.hole' && !obj.hole?.code) {
      skipped += 1;
      continue;
    }
    const at = obj.at ? Date.parse(obj.at) : NaN;
    if ((since != null && Number.isFinite(at) && at < since) ||
        (until != null && Number.isFinite(at) && at > until)) {
      windowed += 1;
      continue;
    }
    events += 1;
    if (obj.at) {
      if (firstSeen == null || obj.at < firstSeen) firstSeen = obj.at;
      if (lastSeen == null || obj.at > lastSeen) lastSeen = obj.at;
    }

    const method = String(obj.method || 'GET').toUpperCase();
    const rawPath = String(obj.path || '/').split('?')[0] || '/';
    const template = obj.path_template || pathTemplate(rawPath);
    const host = String(obj.host || 'default').toLowerCase();
    const code = obj.hole?.code || 'UNKNOWN';
    const key = `${method} ${host} ${template} ${code} ${obj.phase || 'request'}`;

    let g = groups.get(key);
    if (!g) {
      const inDna = dnaRoutes
        ? dnaRoutes.some(
            (r) =>
              String(r.method).toUpperCase() === method &&
              String(r.path_template) === template &&
              (String(r.host || 'default').toLowerCase() === host ||
                String(r.host || 'default').toLowerCase() === 'default'),
          )
        : null;
      const pathKnown = dnaRoutes
        ? dnaRoutes.some((r) => String(r.path_template) === template)
        : false;
      g = {
        method,
        path_template: template,
        host,
        code,
        phase: obj.phase || 'request',
        reason: obj.hole?.reason || null,
        class: triageClass(code, inDna === true, pathKnown),
        severity: 'normal',
        count: 0,
        first_seen: obj.at || null,
        last_seen: obj.at || null,
        samples: [],
        in_dna: inDna,
      };
      if (obj.sensitivity) g.sensitivity = obj.sensitivity;
      groups.set(key, g);
    }
    g.count += 1;
    if (obj.severity === 'high') g.severity = 'high';
    if (obj.sensitivity && !g.sensitivity) g.sensitivity = obj.sensitivity;
    if (obj.at) {
      if (!g.first_seen || obj.at < g.first_seen) g.first_seen = obj.at;
      if (!g.last_seen || obj.at > g.last_seen) g.last_seen = obj.at;
    }
    if (g.samples.length < maxSamples && !g.samples.includes(rawPath)) g.samples.push(rawPath);
  }

  const list = [...groups.values()].sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1;
    if (b.count !== a.count) return b.count - a.count;
    return a.path_template.localeCompare(b.path_template);
  });

  const byClass = {};
  const byCode = {};
  let high = 0;
  for (const g of list) {
    byClass[g.class] = (byClass[g.class] || 0) + g.count;
    byCode[g.code] = (byCode[g.code] || 0) + g.count;
    if (g.severity === 'high') high += g.count;
  }

  const blockers = list.filter((g) => g.severity === 'high');
  let nextStep = 'enforce';
  if (blockers.length) nextStep = 'investigate_credential_drift';
  else if (byClass.certified_surface_drift) nextStep = 'relearn_or_fix_app';
  else if (byClass.new_surface || byClass.new_method_on_known_path) nextStep = 'review_new_surface';

  return {
    kind: 'helix.triage',
    events,
    skipped,
    outside_window: windowed,
    window: {
      since: opts.since || null,
      until: opts.until || null,
      first_seen: firstSeen,
      last_seen: lastSeen,
    },
    surfaces: list.length,
    totals: { holes: events, high, by_class: byClass, by_code: byCode },
    groups: list,
    blockers: blockers.map((g) => `${g.method} ${g.path_template} (${g.code})`),
    next_step: nextStep,
  };
}

/**
 * Digest a shadow/SIEM NDJSON file. Missing file is reported, never silently empty.
 * @param {string} filePath
 * @param {{ dna?: object|null, since?: string, until?: string, samples?: number }} [opts]
 */
export function triageShadowLogFile(filePath, opts = {}) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { ...triageShadowLog([], opts), missing: true, path: filePath || null };
  }
  return { ...triageShadowLog(fs.readFileSync(filePath, 'utf8'), opts), missing: false, path: filePath };
}

export {
  enrichSiemHoleEvent,
  taxonomyForHoleCode,
  SIEM_SCHEMA_VERSION,
  HOLE_TAXONOMY,
} from './siem-enrich.mjs';

function stableStringify(obj) {
  return JSON.stringify(sortKeysDeep(obj));
}

function sortKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      out[k] = sortKeysDeep(value[k]);
    }
    return out;
  }
  return value;
}
