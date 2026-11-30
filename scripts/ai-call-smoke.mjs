#!/usr/bin/env node
/** Prove HX-AI-TOOL (model tool allowlist + max) and HX-AI-LEAK (noleak fields) on a response. Token: AI_CALL_SMOKE_OK */
import { join } from 'node:path';
import { seedDnaFromCwlFile, resolveCwlRoot } from '../packages/cwl-bridge/index.mjs';
import { scoreResponse } from '../packages/dna-core/index.mjs';

function assert(c, m) { if (!c) throw new Error(m); }
const cwlRoot = resolveCwlRoot();
const file = join(cwlRoot, 'fixtures/language-gold/42-ai-effect/routes.cwl');
const seeded = await seedDnaFromCwlFile(file);
const route = seeded.routes.find((r) => r.path_template === '/chat');
assert(route?.ai?.model === 'support-bot', 'ai seeded from CWL');
assert(route.ai.tools.some((t) => t.name === 'refund' && t.max === 1), 'tool max seeded');
assert(route.ai.noleak.join() === 'card_number,api_key', 'noleak seeded');
const code = (r, body) => scoreResponse(r, { contentType: 'application/json', status: 200, body }).hole?.code ?? null;
const oa = (...names) => ({ choices: [{ message: { tool_calls: names.map((n) => ({ function: { name: n, arguments: '{}' } })) } }] });
const an = (...names) => ({ content: names.map((n) => ({ type: 'tool_use', name: n, input: {} })) });
// the fixture's response fingerprint is {ok}; isolate AI checks from schema drift
const r = { ...route, response_key_fingerprint: null };

assert(code(r, { ok: true }) === null, 'plain reply passes');
assert(code(r, oa('lookup_order')) === null, 'declared tool (openai) passes');
assert(code(r, an('lookup_order', 'refund')) === null, 'declared tools (anthropic) pass');
assert(code(r, oa('delete_all')) === 'HX-AI-TOOL', 'undeclared tool blocked');
assert(code(r, an('shell')) === 'HX-AI-TOOL', 'undeclared tool_use blocked');
assert(code(r, oa('refund', 'refund')) === 'HX-AI-TOOL', 'over max=1 blocked');
assert(code(r, oa('lookup_order', 'lookup_order', 'lookup_order')) === null, 'no max = unlimited');
assert(code(r, { ok: true, data: { user: { card_number: '4111' } } }) === 'HX-AI-LEAK', 'nested noleak key blocked');
assert(code(r, [{ api_key: 'k' }]) === 'HX-AI-LEAK', 'noleak key in array blocked');
assert(code(r, { ok: true, reply: 'Sure! card_number: 4111' }) === 'HX-AI-LEAK', 'noleak name embedded in string value blocked');
assert(code(r, { ok: true, reply: '{"api_key":"k"}' }) === 'HX-AI-LEAK', 'stringified JSON noleak blocked');
assert(code(r, { ok: true, reply: 'my card number is on file' }) === null, 'prose mentioning field without assignment passes');
assert(code({ ...r, ai: { ...r.ai, marked: ['CANARY-7f3a'] } }, { ok: true, reply: 'x CANARY-7f3a y' }) === 'HX-AI-LEAK', 'marked secret value blocked');
const leak = scoreResponse(r, { contentType: 'application/json', status: 200, body: { card_number: '4111111111111111' } });
assert(!JSON.stringify(leak.hole).includes('4111111111111111'), 'hole never echoes the value');
assert(code(r, 'plain text') === 'HX-AI-LEAK', 'uninspectable body fails closed when noleak declared');
assert(code({ ...route, response_key_fingerprint: null, ai: undefined }, oa('delete_all')) === null, 'no ai declared: not enforced (never learned)');
const blind = await seedDnaFromCwlFile(file, { cwlRoot: join(cwlRoot, 'no-such-root') });
assert(code({ ...blind.routes.find((x) => x.path_template === '/chat'), response_key_fingerprint: null }, { ok: true }) === 'HX-AI-TOOL', 'unresolvable fails closed');
console.log('AI_CALL_SMOKE_OK');
