import { build } from 'esbuild';
await build({
  entryPoints: ['entry.mjs'], outfile: 'helix-guard.bundle.mjs', bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
