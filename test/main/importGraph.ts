/**
 * Static import graph of the repository, used by the architecture tests.
 * Paths are repo-relative with forward slashes.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/** `value` loads the module at runtime, `type` is erased, `dynamic` is a lazy `import()`. */
export type ImportKind = 'value' | 'type' | 'dynamic';
export type Edge = { to: string; kind: ImportKind };
export type ImportGraph = {
  edges: Map<string, Edge[]>;
  /** Local imports that point at no file, as `from -> specifier`. */
  unresolved: string[];
};

const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs'];
const RESOLVE_SUFFIXES = [
  '',
  ...SOURCE_EXTENSIONS,
  '.d.ts',
  ...SOURCE_EXTENSIONS.map((ext) => `/index${ext}`),
];
/** `paths: { "*": ["./src/*"] }` aliases used across the code base. */
const SRC_ALIASES = ['common/', 'main/', 'renderer/', 'cli/', 'mobile-backend/'];

export const isSourceFile = (file: string) =>
  SOURCE_EXTENSIONS.some((ext) => file.endsWith(ext)) && !file.endsWith('.d.ts');

const isTypeOnlyImport = (node: ts.ImportDeclaration) => {
  const clause = node.importClause;
  if (!clause) return false; // side-effect import
  if (clause.isTypeOnly) return true;
  const bindings = clause.namedBindings;
  return (
    !clause.name &&
    !!bindings &&
    ts.isNamedImports(bindings) &&
    bindings.elements.length > 0 &&
    bindings.elements.every((element) => element.isTypeOnly)
  );
};

/** The module specifiers a source file imports, with how each is used. */
export function parseImports(fileName: string, source: string) {
  const scriptKind = /\.[jt]sx$/.test(fileName) ? ts.ScriptKind.TSX : undefined;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, scriptKind);
  const imports: { specifier: string; kind: ImportKind }[] = [];

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      imports.push({
        specifier: node.moduleSpecifier.text,
        kind: isTypeOnlyImport(node) ? 'type' : 'value',
      });
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      imports.push({
        specifier: node.moduleSpecifier.text,
        kind: node.isTypeOnly ? 'type' : 'value',
      });
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      imports.push({
        specifier: node.moduleReference.expression.text,
        kind: node.isTypeOnly ? 'type' : 'value',
      });
    } else if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      const specifier = node.arguments[0].text;
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword)
        imports.push({ specifier, kind: 'dynamic' });
      else if (ts.isIdentifier(node.expression) && node.expression.text === 'require')
        imports.push({ specifier, kind: 'value' });
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      imports.push({ specifier: node.argument.literal.text, kind: 'type' });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return imports;
}

/**
 * Resolves a specifier to a repo-relative file. Returns `null` for packages and
 * `undefined` for a local import that points at no file.
 */
export function resolveImport(
  from: string,
  specifier: string,
  exists: (file: string) => boolean,
): string | null | undefined {
  const bare = specifier.replace(/\?.*$/, ''); // vite `?raw` / `?worker`
  let base: string;
  if (bare.startsWith('.')) base = path.posix.join(path.posix.dirname(from), bare);
  else if (SRC_ALIASES.some((alias) => bare.startsWith(alias))) base = `src/${bare}`;
  else return null;
  return RESOLVE_SUFFIXES.map((suffix) => base + suffix).find(exists);
}

/** Builds the import graph of `files` (repo-relative) read through `read`. */
export function buildImportGraph(
  files: string[],
  read: (file: string) => string,
  exists: (file: string) => boolean,
): ImportGraph {
  const edges = new Map<string, Edge[]>();
  const unresolved: string[] = [];
  for (const file of files) {
    const fileEdges: Edge[] = [];
    for (const { specifier, kind } of parseImports(file, read(file))) {
      const to = resolveImport(file, specifier, exists);
      if (to === undefined) unresolved.push(`${file} -> ${specifier}`);
      else if (to) fileEdges.push({ to, kind: to.endsWith('.d.ts') ? 'type' : kind });
    }
    edges.set(file, fileEdges);
  }
  return { edges, unresolved };
}

/** Every source file below `dirs`, repo-relative. */
export function listSourceFiles(root: string, dirs: string[]): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') walk(rel);
      } else if (isSourceFile(rel)) out.push(rel);
    }
  };
  dirs.forEach(walk);
  return out.sort();
}

/** Repository graph read from disk. */
export function loadRepoGraph(root: string, dirs: string[]) {
  const exists = (file: string) => {
    try {
      return fs.statSync(path.join(root, file)).isFile();
    } catch {
      return false;
    }
  };
  return buildImportGraph(
    listSourceFiles(root, dirs),
    (file) => fs.readFileSync(path.join(root, file), 'utf8'),
    exists,
  );
}

/** Strongly connected components with more than one file, using only `kinds` edges. */
export function findCycles(graph: ImportGraph, kinds: ImportKind[] = ['value']): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cycles: string[][] = [];
  let counter = 0;

  const connect = (node: string) => {
    index.set(node, counter);
    low.set(node, counter++);
    stack.push(node);
    onStack.add(node);
    for (const { to, kind } of graph.edges.get(node) ?? []) {
      if (!kinds.includes(kind) || !graph.edges.has(to)) continue;
      if (!index.has(to)) {
        connect(to);
        low.set(node, Math.min(low.get(node)!, low.get(to)!));
      } else if (onStack.has(to)) {
        low.set(node, Math.min(low.get(node)!, index.get(to)!));
      }
    }
    if (low.get(node) !== index.get(node)) return;
    const component: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      onStack.delete(member);
      component.push(member);
    } while (member !== node);
    if (component.length > 1) cycles.push(component.sort());
  };

  for (const node of graph.edges.keys()) if (!index.has(node)) connect(node);
  return cycles;
}

/** Files reachable from `entries` through `kinds` edges. */
export function reachableFrom(
  graph: ImportGraph,
  entries: string[],
  kinds: ImportKind[] = ['value', 'type', 'dynamic'],
): Set<string> {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const { to, kind } of graph.edges.get(file) ?? [])
      if (kinds.includes(kind)) queue.push(to);
  }
  return seen;
}
