/**
 * Architecture rules, checked on the static import graph:
 * layering between processes, no new import cycles, no dead source files and
 * no imports of missing files. `import type` edges are erased at build time,
 * so only runtime edges count for layering and cycles.
 */
import path from 'node:path';
import {
  findCycles,
  loadRepoGraph,
  reachableFrom,
  type Edge,
  type ImportKind,
} from './importGraph';

const ROOT = path.resolve(__dirname, '../..');
const graph = loadRepoGraph(ROOT, ['src', 'test/main']);
const sourceFiles = [...graph.edges.keys()].filter((file) => file.startsWith('src/'));

const RUNTIME: ImportKind[] = ['value', 'dynamic'];

type Layer = 'common' | 'main' | 'worker' | 'renderer' | 'cli' | 'mobile';

const layerOf = (file: string): Layer | undefined => {
  if (file.startsWith('src/common/')) return 'common';
  if (file.startsWith('src/main/src/workers/')) return 'worker';
  if (file.startsWith('src/main/')) return 'main';
  if (file.startsWith('src/renderer/')) return 'renderer';
  if (file.startsWith('src/cli/')) return 'cli';
  if (file.startsWith('src/mobile-backend/')) return 'mobile';
  return undefined;
};

/** Runtime edges from `from` files to `to` files, as `a -> b`. */
const runtimeImports = (from: (file: string) => boolean, to: (file: string) => boolean) =>
  sourceFiles
    .filter(from)
    .flatMap((file) =>
      (graph.edges.get(file) ?? [])
        .filter((edge: Edge) => RUNTIME.includes(edge.kind) && to(edge.to))
        .map((edge) => `${file} -> ${edge.to}`),
    );

const inLayer = (...layers: Layer[]) => (file: string) => layers.includes(layerOf(file)!);

describe('layering', () => {
  it('common code runs everywhere, so it loads no process-specific code', () => {
    expect(
      runtimeImports(inLayer('common'), inLayer('main', 'worker', 'renderer', 'cli', 'mobile')),
    ).toEqual([]);
  });

  it('the renderer only shares types with the backend', () => {
    expect(
      runtimeImports(inLayer('renderer'), inLayer('main', 'worker', 'cli', 'mobile')),
    ).toEqual([]);
  });

  it('the main process never loads renderer or CLI code', () => {
    expect(runtimeImports(inLayer('main'), inLayer('renderer', 'cli'))).toEqual([]);
  });

  it('workers never load main-process services', () => {
    expect(
      runtimeImports(inLayer('worker'), (file) => file.startsWith('src/main/src/functions/')),
    ).toEqual([]);
  });

  it('the main process never loads the worker runtime', () => {
    const loaded = reachableFrom(graph, ['src/main/main.ts', 'src/main/mcp-stdio.ts'], RUNTIME);
    expect(loaded.has('src/main/src/workers/lib/workerScript.ts')).toBe(false);
  });
});

/**
 * Known cycles. A cycle may shrink or disappear, but never grow or appear
 * elsewhere; remove files from here as they leave a cycle.
 */
const ALLOWED_CYCLES: Record<string, string[]> = {
  // The bot runtime and the plugin runtime use each other: `join` attaches
  // actions that run plugins, and the plugin API exposes `join` and the bot.
  'worker bot core': [
    'src/main/src/workers/bot/Bot.js',
    'src/main/src/workers/bot/BotSession.ts',
    'src/main/src/workers/bot/botActions.js',
    'src/main/src/workers/bot/extensions/botExtension.js',
    'src/main/src/workers/bot/itemTransferV2.js',
    'src/main/src/workers/bot/join.js',
    'src/main/src/workers/bot/plugin/RecipeActions.ts',
    'src/main/src/workers/bot/screenPrompts.js',
    'src/main/src/workers/bot/statemachines/BotMachine.ts',
    'src/main/src/workers/bot/statemachines/BotStatemachine.js',
    'src/main/src/workers/bot/statemachines/joinGamemode/joinGamemodeBehaviourV3.ts',
    'src/main/src/workers/bot/triggers.ts',
    'src/main/src/workers/bot/usserPlugin.js',
    'src/main/src/workers/compiler/jsRuntime.ts',
    'src/main/src/workers/compiler/scriptActions.ts',
    'src/main/src/workers/compiler/scriptApi.ts',
    'src/main/src/workers/compiler/scriptRuntime.ts',
    'src/main/src/workers/lib/MissingDataHandler.ts',
    'src/main/src/workers/scripts/iterateAlts.ts',
  ],
  // Recursive renderer: nodes render components that render child nodes.
  'ui extension renderer': [
    'src/renderer/components/uiExtension/UiView.tsx',
    'src/renderer/components/uiExtension/components/display.tsx',
    'src/renderer/components/uiExtension/components/index.ts',
    'src/renderer/components/uiExtension/components/inputs.tsx',
    'src/renderer/components/uiExtension/components/layout.tsx',
  ],
};

describe('import cycles', () => {
  const cycles = findCycles(graph, ['value']);
  const allowedGroupOf = (file: string) =>
    Object.keys(ALLOWED_CYCLES).find((name) => ALLOWED_CYCLES[name].includes(file));

  it('has no cycles outside the known ones', () => {
    const unexpected = cycles.filter((cycle) => {
      const group = allowedGroupOf(cycle[0]);
      return !group || cycle.some((file) => !ALLOWED_CYCLES[group].includes(file));
    });
    expect(unexpected).toEqual([]);
  });

  it('lists only files that are still in a cycle', () => {
    const cyclic = new Set(cycles.flat());
    const stale = Object.values(ALLOWED_CYCLES)
      .flat()
      .filter((file) => !cyclic.has(file));
    expect(stale).toEqual([]);
  });
});

/** Build entry points (esbuild, vite, mobile backend, needle runtime). */
const ENTRY_POINTS = [
  'src/main/main.ts',
  'src/main/preload.ts',
  'src/main/mcp-stdio.ts',
  'src/main/src/workers/main.worker.js',
  'src/main/src/ai/runtime/worker.ts',
  'src/renderer/index.tsx',
  'src/cli/cli.ts',
  'src/mobile-backend/main.ts',
  'src/mobile-backend/mobileDns.ts',
  'src/mobile-backend/mobileFetchInject.ts',
  'src/mobile-backend/mobileTranspile.ts',
  'src/mobile-backend/tolerantParser.ts',
];

/** Source files kept on purpose although nothing imports them. */
const UNREFERENCED_ON_PURPOSE = [
  // Dev-only packet tracer, enabled by hand in bot/join.js.
  'src/main/src/workers/bot/extensions/packetDebugger.js',
];

const isToolingFile = (file: string) =>
  /\.test\.tsx?$|\/__tests__\/|\/setupTests\.ts$|\/vite(\.prod)?\.config\.ts$/.test(file);

describe('dead code', () => {
  it('every source file is reachable from a build entry point', () => {
    const used = reachableFrom(graph, ENTRY_POINTS);
    const dead = sourceFiles.filter(
      (file) => !used.has(file) && !isToolingFile(file) && !UNREFERENCED_ON_PURPOSE.includes(file),
    );
    expect(dead).toEqual([]);
  });

  it('entry points and kept files exist', () => {
    const missing = [...ENTRY_POINTS, ...UNREFERENCED_ON_PURPOSE].filter(
      (file) => !graph.edges.has(file),
    );
    expect(missing).toEqual([]);
  });

  it('no source or test imports a missing file', () => {
    expect(graph.unresolved).toEqual([]);
  });
});
