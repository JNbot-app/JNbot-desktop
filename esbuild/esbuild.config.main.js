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

async function build() {
  const define = { 'process.env.NODE_ENV': '"development"', ...buildSecrets };
  const contexts = await createMainContexts({
    mainEntries: ['./src/main/main.ts', './src/main/preload.ts'],
    bundle: true,
    platform: 'node',
    minify: false,
    keepNames: true, // If false we get an error in discord.js
    // esbuild-wasm (TS plugin transpilation, see functions/transpile.ts) stays
    // external so it's never inlined into main.js. The packaged app doesn't ship
    // the root node_modules, so the two files transpile.ts needs are copied into
    // the build output instead (see copyEsbuildWasm.js).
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
    define,
    plugins: [progress()],
  });

  await Promise.all([
    ...contexts.map((ctx) => ctx.rebuild()),
    buildMainChunks({ minify: false, define }),
  ]);
  copyEsbuildWasm();
  copyWasmParser();
  copyNeedle(OUT_DIR);
  copyWorkerData();
  console.info('Main process ready');

  await Promise.all(contexts.map((ctx) => ctx.watch()));
}

build().catch(() => process.exit(1));
