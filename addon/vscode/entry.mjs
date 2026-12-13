// esbuild entry: preload the Secure modules the guard needs, then run the guard unchanged.
// WebIR (src/webir.json surfaces) comes from the CWL pillar checkout at build time, so the bundle needs no checkout at run time.
import * as codeDrift from '../../packages/cwl-bridge/code-drift.mjs';
import * as bridge from '../../packages/cwl-bridge/index.mjs';
import * as dna from '../../packages/dna-core/index.mjs';
import * as webir from '../../../chrysalis-cwl/packages/webir/dist/index.js';
import * as emit from '../../../chrysalis-cwl/scripts/hub-ingest/hub-emit-cwl-webir.mjs';
globalThis.__HELIX_BUNDLED = { 'cwl-bridge/code-drift.mjs': codeDrift, 'cwl-bridge/index.mjs': bridge, 'dna-core/index.mjs': dna, 'webir/emit.mjs': { webir, emit } };
await import('../claude-code/hooks/helix-guard.mjs');
