#!/usr/bin/env node
/** Convert's lowered ai.call (WebIR) must seed the same DNA `ai` as the parsed route.ai. Token: AI_CALL_WEBIR_SMOKE_OK. Skips if Convert is absent. */
import { join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { deepStrictEqual } from 'node:assert';
import { seedDnaFromCwlFile, attachAiFromWebir, resolveCwlRoot } from '../packages/cwl-bridge/index.mjs';

const exp = resolve(process.env.CHRYSALIS_CONVERT_ROOT || '../chrysalis-convert', 'scripts/hub-ingest/export-cwl-webir.mjs');
if (!existsSync(exp)) { console.log('AI_CALL_WEBIR_SMOKE_SKIP convert not found'); process.exit(0); }
const { exportCwlFileToWebirJson } = await import(pathToFileURL(exp).href);
const file = join(resolveCwlRoot(), 'fixtures/language-gold/42-ai-effect/routes.cwl');
const s = await exportCwlFileToWebirJson(file);
const snap = typeof s === 'string' ? JSON.parse(s) : s;
const viaRoute = (await seedDnaFromCwlFile(file)).routes.find((r) => r.path_template === '/chat').ai;
const bare = await seedDnaFromCwlFile(file); for (const r of bare.routes) delete r.ai;
const viaWebir = attachAiFromWebir(bare, snap).routes.find((r) => r.path_template === '/chat').ai;
if (!viaWebir) throw new Error('ai.call not joined to route');
deepStrictEqual(viaWebir, viaRoute);
console.log('AI_CALL_WEBIR_SMOKE_OK');
