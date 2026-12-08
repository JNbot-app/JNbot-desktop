import {
  buildImportGraph,
  findCycles,
  parseImports,
  reachableFrom,
  resolveImport,
} from './importGraph';

const graphOf = (files: Record<string, string>) =>
  buildImportGraph(
    Object.keys(files),
    (file) => files[file],
    (file) => file in files,
  );

describe('parseImports', () => {
  it('tells runtime, type-only and lazy imports apart', () => {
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
  });

  it('parses JSX files', () => {
    expect(parseImports('x.tsx', `import A from './a';\nconst x = <A />;`)).toEqual([
      { specifier: './a', kind: 'value' },
    ]);
  });
});

describe('resolveImport', () => {
  const files = new Set(['src/a/b.ts', 'src/a/c/index.tsx', 'src/common/d.ts', 'src/e.txt']);
  const exists = (file: string) => files.has(file);

  it('resolves relative paths, index files and src aliases', () => {
    expect(resolveImport('src/a/x.ts', './b', exists)).toBe('src/a/b.ts');
    expect(resolveImport('src/a/x.ts', './c', exists)).toBe('src/a/c/index.tsx');
    expect(resolveImport('src/a/x.ts', 'common/d', exists)).toBe('src/common/d.ts');
  });

  it('strips vite query suffixes', () => {
    expect(resolveImport('src/a/x.ts', '../e.txt?raw', exists)).toBe('src/e.txt');
  });

  it('ignores packages and reports missing local files', () => {
    expect(resolveImport('src/a/x.ts', 'react', exists)).toBeNull();
    expect(resolveImport('src/a/x.ts', './missing', exists)).toBeUndefined();
  });
});

describe('graph analysis', () => {
  const graph = graphOf({
    'src/a.ts': `import { b } from './b'; import type { T } from './t';`,
    'src/b.ts': `import { c } from './c';`,
    'src/c.ts': `import { a } from './a'; const t = () => import('./lazy');`,
    'src/t.ts': `import { a } from './a';`,
    'src/lazy.ts': `import { c } from './c'; import './gone';`,
    'src/dead.ts': ``,
  });

  it('records imports of missing files', () => {
    expect(graph.unresolved).toEqual(['src/lazy.ts -> ./gone']);
  });

  it('finds runtime cycles but ignores type-only and lazy edges', () => {
    expect(findCycles(graph)).toEqual([['src/a.ts', 'src/b.ts', 'src/c.ts']]);
  });

  it('includes chosen edge kinds in cycles', () => {
    expect(findCycles(graph, ['value', 'type', 'dynamic'])).toEqual([
      ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/lazy.ts', 'src/t.ts'],
    ]);
  });

  it('walks only the chosen edge kinds', () => {
    expect([...reachableFrom(graph, ['src/a.ts'])].sort()).toEqual([
      'src/a.ts',
      'src/b.ts',
      'src/c.ts',
      'src/lazy.ts',
      'src/t.ts',
    ]);
    expect([...reachableFrom(graph, ['src/a.ts'], ['value'])].sort()).toEqual([
      'src/a.ts',
      'src/b.ts',
      'src/c.ts',
    ]);
  });
});
