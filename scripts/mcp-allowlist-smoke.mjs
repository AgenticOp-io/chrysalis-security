#!/usr/bin/env node
/** Prove MCP tools/call allowlist (HX-AI-TOOL) + arg shapes (HX-VALUE-DRIFT), declared only. Token: MCP_ALLOWLIST_SMOKE_OK */
import { join } from 'node:path';
import { seedDnaFromCwlFile, resolveCwlRoot } from '../packages/cwl-bridge/index.mjs';
import { scoreRequest } from '../packages/dna-core/index.mjs';

function assert(c, m) { if (!c) throw new Error(m); }
const cwlRoot = resolveCwlRoot();
const file = join(cwlRoot, 'fixtures/language-gold/44-mcp-dialect/routes.cwl');
const seeded = await seedDnaFromCwlFile(file);
assert(seeded.mcp?.servers?.[0]?.tools?.length === 2, 'mcp tools seeded from CWL');
const call = (name, args, extra = {}) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, ...extra } });
const at = Object.fromEntries(seeded.mcp.servers.map((s) => [s.id, s.at]));
assert(at.orders === '/mcp' && at.billing === '/mcp/billing', 'server at paths seeded (default /mcp)');
for (const p of ['/mcp', '/mcp/billing']) assert(seeded.routes.some((r) => r.method === 'POST' && r.path_template === p), `MCP route seeded: ${p}`);
const dnaMcp = { routes: seeded.routes, mcp: seeded.mcp };
const code = (dna, body, path = '/mcp/billing') => scoreRequest(dna, { method: 'POST', path, host: 'default', body }).hole?.code ?? null;


assert(code(dnaMcp, { message: 'hi' }, '/chat') === null, 'non-MCP body untouched');
assert(code(dnaMcp, call('lookup_order', { order_id: 'A1' })) === null, 'declared tool passes');
assert(code(dnaMcp, call('refund', { order_id: 'A1', amount: 5 })) === null, 'declared tool + int arg passes');
assert(code(dnaMcp, call('delete_all', {})) === 'HX-AI-TOOL', 'undeclared tool blocked');
assert(code(dnaMcp, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: {} }) === 'HX-AI-TOOL', 'nameless blocked');
assert(code(dnaMcp, call('lookup_order', { order_id: 'A1', extra: 1 })) === 'HX-AI-TOOL', 'undeclared arg blocked');
assert(code(dnaMcp, call('lookup_order', {})) === 'HX-VALUE-DRIFT', 'required arg missing');
assert(code(dnaMcp, call('lookup_order', { order_id: 'x'.repeat(21) })) === 'HX-VALUE-DRIFT', 'max blocked');
assert(code(dnaMcp, call('refund', { order_id: 'A', amount: 501 })) === 'HX-VALUE-DRIFT', 'int max blocked');
assert(code(dnaMcp, call('refund', { order_id: 'A', amount: 'x' })) === 'HX-VALUE-DRIFT', 'int type blocked');
assert(code(dnaMcp, call('lookup_order', 'str')) === 'HX-VALUE-DRIFT', 'non-object args blocked');
assert(code(dnaMcp, [call('lookup_order', { order_id: 'A' }), call('nope', {})]) === 'HX-AI-TOOL', 'batch: one bad blocks');
assert(code(dnaMcp, { jsonrpc: '2.0', id: 1, method: 'tools/list' }) === null, 'other methods out of scope');
// no declaration -> no enforcement (never learned)
const bare = { routes: dnaMcp.routes };
assert(code(bare, call('anything', { a: 1 })) === null, 'no mcp declared: not enforced');
// unresolvable module + declared mcp -> fail closed
const blind = await seedDnaFromCwlFile(file, { cwlRoot: join(cwlRoot, 'no-such-root') });
assert(code({ ...blind, routes: dnaMcp.routes }, call('lookup_order', { order_id: 'A1' })) === 'HX-AI-TOOL', 'unresolvable fails closed');
console.log('MCP_ALLOWLIST_SMOKE_OK');
