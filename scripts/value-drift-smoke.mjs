#!/usr/bin/env node
/** Prove HX-VALUE-DRIFT: declared shapes only. Token: VALUE_DRIFT_SMOKE_OK */
import { scoreRequest } from '../packages/dna-core/index.mjs';

function assert(c, m) {
  if (!c) throw new Error(m);
}
const route = (extra) => ({
  method: 'POST', path_template: '/api/items', host: 'default', ...extra,
});
const dna = (extra) => ({ routes: [route(extra)] });
const req = (o) => ({ method: 'POST', path: '/api/items', host: 'default', ...o });
const code = (d, o) => scoreRequest(d, req(o)).hole?.code ?? null;

const shaped = dna({
  value_shapes: {
    query: {
      q: { kind: 'string', max: 8, pattern: '^[a-z ]+$' },
      page: { kind: 'int', min: 1, max: 500 },
      sort: { kind: 'enum', enum: ['asc', 'desc'] },
    },
    body: { email: { kind: 'string', max: 20, required: true }, n: { kind: 'int', min: 0 } },
  },
});
assert(code(shaped, { query: '?q=abc&page=2&sort=asc', body: { email: 'a@b.c' } }) === null, 'in-shape allowed');
for (const [name, o] of Object.entries({
  'pattern': { query: '?q=AB', body: { email: 'a' } },
  'str max': { query: '?q=abcdefghij', body: { email: 'a' } },
  'int max': { query: '?page=501', body: { email: 'a' } },
  'int type': { query: '?page=x', body: { email: 'a' } },
  'enum': { query: '?sort=up', body: { email: 'a' } },
  'repeated param': { query: '?q=ok&q=BAD', body: { email: 'a' } },
  'body max': { body: { email: 'x'.repeat(21) } },
  'body type': { body: { email: { $ne: 1 } } },
  'body int min': { body: { email: 'a', n: -1 } },
  'required body missing': { body: { n: 1 } },
})) assert(code(shaped, o) === 'HX-VALUE-DRIFT', `block: ${name}`);

const r = scoreRequest(shaped, req({ query: '?q=SECRET', body: { email: 'a' } }));
assert(!JSON.stringify(r.hole).includes('SECRET'), 'reason never carries the value');

assert(code(dna({ value_shapes: { query: { q: { kind: 'string', required: true } } } }), { query: '' }) === 'HX-VALUE-DRIFT', 'required query');
// hostile patterns fail closed, never hang
assert(code(dna({ value_shapes: { query: { q: { kind: 'string', pattern: '(a+)+$' } } } }), { query: '?q=' + 'a'.repeat(40) + '!' }) === 'HX-VALUE-DRIFT', 'unsafe pattern');
assert(code(dna({ value_shapes: { query: { q: { kind: 'string', pattern: '(' } } } }), { query: '?q=a' }) === 'HX-VALUE-DRIFT', 'bad pattern');

// unshaped: unchanged, even with odd values
const plain = dna({});
assert(code(plain, { query: '?q=<script>', body: { email: 123 } }) === null, 'unshaped untouched');
assert(code(dna({ value_shapes: {} }), { query: '?x=1' }) === null, 'empty shapes untouched');
// key checks still run first
const both = dna({ query_key_fingerprint: 'q', value_shapes: { query: { q: { kind: 'int' } } } });
assert(code(both, { query: '?q=1&debug=1' }) === 'HX-QUERY-SCHEMA-DRIFT', 'name drift wins');
console.log('VALUE_DRIFT_SMOKE_OK');
