const progress = require('esbuild-plugin-progress');
const copyEsbuildWasm = require('./copyEsbuildWasm');
const copyWasmParser = require('./copyWasmParser');
const copyNeedle = require('./copyNeedle');
const buildSecrets = require('./buildSecrets');
const {
  OUT_DIR,
  createMainContexts,
  buildMainChunks,
  copyWorkerData,
} = require('./mainChunks');

async function build(options = {}) {
  const contexts = await createMainContexts({
    mainEntries: [
      './src/main/main.ts',
      './src/main/preload.ts',
      './src/main/mcp-stdio.ts',
    ],
    bundle: true,
    platform: 'node',
    minify: true,
    keepNames: true,
    // esbuild-wasm (TS plugin transpilation, see functions/transpile.ts) stays
    // external so it's never inlined into the bundle. The packaged app doesn't
    // ship the root node_modules, so the two files transpile.ts needs are
    // copied into the build output instead (see copyEsbuildWasm.js).
    external: ['electron', 'esbuild-wasm', 'esbuild-wasm/*'],
    loader: {
      '.png': 'file',
      '.webp': 'file',
      '.mp3': 'file',
      '.woff': 'file',
      '.woff2': 'file',
      '.ttf': 'file',
      '.svg': 'file',
      '.tsx': 'tsx',
      '.jsx': 'jsx',
      '.json': 'json',
      '.gz': 'file',
    },
    define: buildSecrets,
    plugins: [progress()],
    ...options,
  });

  await Promise.all([
    ...contexts.map((ctx) => ctx.rebuild()),
    buildMainChunks({ minify: true, define: buildSecrets }),
  ]);
  await Promise.all(contexts.map((ctx) => ctx.dispose()));

  copyWorkerData();
  // esbuild-wasm isn't in the packaged node_modules; copy the files transpile.ts
  // needs into the build output so extraResources ships them.
  copyEsbuildWasm();
  // Same scheme for the Rust→WASM packages (packet parser, seed finder).
  copyWasmParser();
  copyNeedle(OUT_DIR);
}

module.exports = build;
