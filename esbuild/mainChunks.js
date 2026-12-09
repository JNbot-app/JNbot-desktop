const esbuild = require('esbuild');
const path = require('path');

const LAZY_MAIN_CHUNKS = {
  typescript: 'typescript',
  'minecraft-protocol': 'minecraft-protocol',
  werift: 'werift',
  '@anthropic-ai/sdk': 'anthropic-sdk',
};

const WORKER_ROOT = path.resolve(__dirname, '../src/main/src/workers');

// Redirect lazy-loaded heavy packages in main.js to standalone CJS chunk files
// under ./chunks/ so Electron doesn't read or pre-parse them during cold boot.
// Workers keep their normal bundled copies.
const splitMainChunks = {
  name: 'split-main-chunks',
  setup(build) {
    build.onResolve(
      { filter: /^(typescript|minecraft-protocol|werift|@anthropic-ai\/sdk)$/ },
      (args) => {
        if (args.importer && path.resolve(args.importer).startsWith(WORKER_ROOT)) {
          return null;
        }
        const chunkName = LAZY_MAIN_CHUNKS[args.path];
        if (!chunkName) return null;
        return { path: `./chunks/${chunkName}.js`, external: true };
      },
    );
  },
};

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
    outdir: './release/app/dist/main/chunks',
    external: ['electron'],
    define,
  });
}

module.exports = { splitMainChunks, buildMainChunks };
