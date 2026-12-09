import {
  buildImportGraph,
  findCycles,
  parseImports,
  reachableFrom,
  resolveImport,
} from './importGraph';

describe('importGraph', () => {
  it('parses runtime, type-only, dynamic, and JSX imports', () => {
    const source = `
      import a from './a';
      import type B from './b';
      import { type C, type D } from './cd';
      import { type E, f } from './ef';
      import './side-effect';
      export { g } from './g';
      export type { H } from './h';
      const i = require('./i');
      const lazy = () => import('./j');
      type K = import('./k').K;
    `;
    expect(parseImports('x.ts', source)).toEqual([
      { specifier: './a', kind: 'value' },
      { specifier: './b', kind: 'type' },
      { specifier: './cd', kind: 'type' },
      { specifier: './ef', kind: 'value' },
      { specifier: './side-effect', kind: 'value' },
      { specifier: './g', kind: 'value' },
      { specifier: './h', kind: 'type' },
      { specifier: './i', kind: 'value' },
      { specifier: './j', kind: 'dynamic' },
      { specifier: './k', kind: 'type' },
    ]);
    expect(parseImports('x.tsx', `import A from './a';\nconst x = <A />;`)).toEqual([
      { specifier: './a', kind: 'value' },
    ]);
  });

  it('resolves relative paths, index files, aliases, query suffixes, and missing/package imports', () => {
    const files = new Set(['src/a/b.ts', 'src/a/c/index.tsx', 'src/common/d.ts', 'src/e.txt']);
    const exists = (file: string) => files.has(file);

    expect(resolveImport('src/a/x.ts', './b', exists)).toBe('src/a/b.ts');
    expect(resolveImport('src/a/x.ts', './c', exists)).toBe('src/a/c/index.tsx');
    expect(resolveImport('src/a/x.ts', 'common/d', exists)).toBe('src/common/d.ts');
    expect(resolveImport('src/a/x.ts', '../e.txt?raw', exists)).toBe('src/e.txt');
    expect(resolveImport('src/a/x.ts', 'react', exists)).toBeNull();
    expect(resolveImport('src/a/x.ts', './missing', exists)).toBeUndefined();
  });

  it('tracks unresolved imports, cycles, and reachability by edge kind', () => {
    const files: Record<string, string> = {
      'src/a.ts': `import { b } from './b'; import type { T } from './t';`,
      'src/b.ts': `import { c } from './c';`,
      'src/c.ts': `import { a } from './a'; const t = () => import('./lazy');`,
      'src/t.ts': `import { a } from './a';`,
      'src/lazy.ts': `import { c } from './c'; import './gone';`,
      'src/dead.ts': ``,
    };
    const graph = buildImportGraph(Object.keys(files), (f) => files[f], (f) => f in files);

    expect(graph.unresolved).toEqual(['src/lazy.ts -> ./gone']);
    expect(findCycles(graph)).toEqual([['src/a.ts', 'src/b.ts', 'src/c.ts']]);
    expect(findCycles(graph, ['value', 'type', 'dynamic'])).toEqual([
      ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/lazy.ts', 'src/t.ts'],
    ]);
    expect([...reachableFrom(graph, ['src/a.ts'])].sort()).toEqual([
      'src/a.ts', 'src/b.ts', 'src/c.ts', 'src/lazy.ts', 'src/t.ts',
    ]);
    expect([...reachableFrom(graph, ['src/a.ts'], ['value'])].sort()).toEqual([
      'src/a.ts', 'src/b.ts', 'src/c.ts',
    ]);
  });
});
