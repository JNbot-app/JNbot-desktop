const fs = require('fs');
const path = require('path');

/**
 * Rust→WASM packages loaded at runtime. The wasm-bindgen node glue reads its
 * `*_bg.wasm` relative to its own `__dirname`, so the glue and the wasm binary
 * must sit next to each other on disk; they cannot be inlined into the esbuild
 * bundle. They are copied under `dist/main/src`, which electron-builder ships
 * verbatim through `extraResources` (`dist/main/src` -> `Resources/src`), the
 * same scheme used for `main.worker.js` and esbuild-wasm (see copyEsbuildWasm.js).
 *
 *   - mc-packet-parser: `mcPacketParser/` (sibling repo of `app/`), loaded by
 *     `proxyV3/wasmParser.ts`, which falls back to the JS parser without it.
 *   - seedcracker: `native/seedcracker/`, loaded by the bot's seed finder
 *     (`workers/bot/seedFinder/cracker.ts`) from next to `main.worker.js`.
 *
 * Build each with `npm run build` in its folder (`wasm-pack build --target
 * nodejs`). A missing package is skipped with a warning so the app still builds.
 */
const PACKAGES = [
  { source: ['..', 'mcPacketParser', 'pkg'], target: ['src', 'mc-packet-parser'], name: 'mc_packet_parser' },
  { source: ['native', 'seedcracker', 'pkg'], target: ['src', 'workers', 'seedcracker'], name: 'seedcracker' },
];

function copyWasmParser(dist = path.join(__dirname, '..', 'release', 'app', 'dist', 'main')) {
  const root = path.join(__dirname, '..');
  for (const { source, target, name } of PACKAGES) {
    const srcDir = path.join(root, ...source);
    const destDir = path.join(dist, ...target);
    const files = [`${name}.js`, `${name}_bg.wasm`];
    const missing = files.filter((f) => !fs.existsSync(path.join(srcDir, f)));
    if (missing.length) {
      console.warn(
        `[copyWasmParser] skipped ${name}: ${srcDir} is missing ${missing.join(', ')}. ` +
          'Build it with `wasm-pack build --target nodejs` in that folder.',
      );
      continue;
    }
    fs.mkdirSync(destDir, { recursive: true });
    for (const file of files) {
      fs.copyFileSync(path.join(srcDir, file), path.join(destDir, file));
    }
  }
}

module.exports = copyWasmParser;
