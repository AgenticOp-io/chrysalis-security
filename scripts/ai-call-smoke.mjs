#!/usr/bin/env node
/** Prove HX-AI-TOOL (undeclared tool / over max) and HX-AI-LEAK (noleak field), declared only. Token: AI_CALL_SMOKE_OK */
import { join } from 'node:path';
import { seedDnaFromCwlFile, resolveCwlRoot } from '../packages/cwl-bridge/index.mjs';
import { scoreResponse } from '../packages/dna-core/index.mjs';

function assert(c, m) { if (!c) throw new Error(m); }
const cwlRoot = resolveCwlRoot();
const file = join(cwlRoot, 'fixtures/language-gold/42-ai-effect/routes.cwl');
const seeded = await seedDnaFromCwlFile(file);
const route = seeded.routes.find((r) => r.method === 'POST' && r.path_template === '/chat');
assert(route?.ai?.model === 'support-bot', 'route.ai seeded from CWL');
assert(route.ai.tools.length === 2 && route.ai.tools[1].max === 1, 'tools + max seeded');
assert(JSON.stringify(route.ai.noleak) === '["card_number","api_key"]', 'noleak seeded');

const { response_key_fingerprint: _fp, ...open } = route; // isolate the ai checks from schema drift
const run = (r, body, contentType = 'application/json') => scoreResponse(r, { status: 200, contentType, body });
const code = (r, body, ct) => run(r, body, ct).hole?.code ?? null;
const oa = (...names) => ({ choices: [{ message: { tool_calls: names.map((n) => ({ function: { name: n, arguments: '{}' } })) } }] });

assert(code(open, { reply: 'hi' }) === null, 'plain reply passes');
assert(code(open, { ok: oa('lookup_order', 'lookup_order', 'refund') }) === null, 'declared tools pass (refund once)');
assert(code(route, oa('delete_all')) === 'HX-AI-TOOL', 'undeclared tool blocked (OpenAI shape)');
assert(code(route, { content: [{ type: 'tool_use', name: 'delete_all', input: {} }] }) === 'HX-AI-TOOL', 'undeclared tool blocked (Anthropic shape)');
assert(code(route, { jsonrpc: '2.0', method: 'tools/call', params: { name: 'rm' } }) === 'HX-AI-TOOL', 'undeclared tool blocked (MCP shape)');
assert(code(route, oa('refund', 'refund')) === 'HX-AI-TOOL', 'over max=1 blocked');
assert(code(route, { a: oa('refund'), b: oa('refund') }) === 'HX-AI-TOOL', 'max counted across the whole response');
const bad = run(route, oa('delete_all', 'x'));
assert(!bad.hole.reason.includes('arguments'), 'reason names the tool only');

assert(code(route, { card_number: '4111111111111111' }) === 'HX-AI-LEAK', 'noleak top-level field blocked');
const leak = run(route, { data: [{ nested: { api_key: 'sk-secret' } }] });
assert(leak.hole.code === 'HX-AI-LEAK' && leak.hole.reason.includes('api_key') && !leak.hole.reason.includes('sk-secret'), 'nested noleak blocked; value not in reason');
assert(code(open, { note: 'card_number' }) === null, 'a value that merely says the name is not a field');

assert(code({ ...route, ai: { ...route.ai, tools: [] } }, oa('lookup_order')) === 'HX-AI-TOOL', 'tools() empty = none allowed');
assert(code({ ...open, ai: undefined }, { ok: oa('delete_all') }) === null, 'no ai declared: not enforced (never learned)');
assert(code({ ...open, content_class: 'html' }, 'plain text', 'text/plain') === null, 'non-JSON body not inspected');

for (const [name, ai] of [['unresolved', { unresolved: true }], ['garbage', 'x'], ['bad max', { model: 'm', untrusted: [], tools: [{ name: 't', max: -1 }], noleak: [] }], ['no tools array', { model: 'm', noleak: [] }]]) {
  assert(code({ ...route, ai }, { ok: 1 }) === 'HX-AI-TOOL', `malformed ai fails closed: ${name}`);
}
const deep = [...Array(40)].reduce((a) => ({ a }), {});
assert(code(route, deep) === 'HX-AI-TOOL', 'too deep to inspect fails closed');

// module unresolvable but source declares `ai model` -> every route fails closed
const blind = await seedDnaFromCwlFile(file, { cwlRoot: join(cwlRoot, 'no-such-root') });
assert(blind.routes.every((r) => r.ai?.unresolved) && code(blind.routes[0], { ok: 1 }) === 'HX-AI-TOOL', 'unresolvable module fails closed');
console.log('AI_CALL_SMOKE_OK');
