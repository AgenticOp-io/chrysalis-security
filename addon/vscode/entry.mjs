// esbuild entry: preload the Secure modules the guard needs, then run the guard unchanged.
import * as codeDrift from '../../packages/cwl-bridge/code-drift.mjs';
import * as bridge from '../../packages/cwl-bridge/index.mjs';
import * as dna from '../../packages/dna-core/index.mjs';
globalThis.__HELIX_BUNDLED = { 'cwl-bridge/code-drift.mjs': codeDrift, 'cwl-bridge/index.mjs': bridge, 'dna-core/index.mjs': dna };
await import('../claude-code/hooks/helix-guard.mjs');
