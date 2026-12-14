const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const LAZY_MAIN_CHUNKS = {
  typescript: 'typescript',
  'minecraft-protocol': 'minecraft-protocol',
  werift: 'werift',
  '@anthropic-ai/sdk': 'anthropic-sdk',
};

const WORKER_ENTRY = './src/main/src/workers/main.worker.js';
const OUT_DIR = path.join(__dirname, '../release/app/dist/main');

// Redirect lazy-loaded heavy packages to standalone CJS chunk files under
// ./chunks/ so Electron doesn't read or pre-parse them during cold boot. The
// require path is relative to the output file, so this plugin only belongs in
// builds whose outputs sit next to ./chunks (see createMainContexts).
const splitMainChunks = {
  name: 'split-main-chunks',
  setup(build) {
    build.onResolve(
      { filter: /^(typescript|minecraft-protocol|werift|@anthropic-ai\/sdk)$/ },
      (args) => ({ path: `./chunks/${LAZY_MAIN_CHUNKS[args.path]}.js`, external: true }),
    );
  },
};

/**
 * Main-process and worker esbuild contexts. They are separate builds because
 * esbuild can't tell which entry a shared module (mineflayer → minecraft-protocol,
 * src/main/src/functions/*) is bundled for: only the main process uses the lazy
 * chunks, the worker keeps its own bundled copies.
 */
function createMainContexts({ mainEntries, ...options }) {
  const shared = { ...options, outdir: OUT_DIR, outbase: './src/main' };
  return Promise.all([
    esbuild.context({
      ...shared,
      entryPoints: mainEntries,
      plugins: [...(options.plugins ?? []), splitMainChunks],
    }),
    esbuild.context({ ...shared, entryPoints: [WORKER_ENTRY] }),
  ]);
}

function buildMainChunks({ minify = true, define = {} } = {}) {
  const entryPoints = Object.fromEntries(
    Object.entries(LAZY_MAIN_CHUNKS).map(([pkg, chunkName]) => [
      chunkName,
      require.resolve(pkg),
    ]),
  );
  return esbuild.build({
    entryPoints,
    bundle: true,
    platform: 'node',
    minify,
    keepNames: true,
    outdir: path.join(OUT_DIR, 'chunks'),
    external: ['electron'],
    define,
  });
}

/** minecraft-data's JSON files, read by the worker at runtime. */
function copyWorkerData() {
  fs.cpSync(
    path.join(__dirname, '../node_modules/minecraft-data/minecraft-data/data'),
    path.join(OUT_DIR, 'src/workers/data'),
    { recursive: true },
  );
}

module.exports = { OUT_DIR, createMainContexts, buildMainChunks, copyWorkerData };
