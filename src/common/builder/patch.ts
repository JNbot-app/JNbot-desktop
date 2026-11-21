/** Minimal JSON Patch (RFC 6902): edits cost a few tokens instead of a whole spec. */

export type PatchOp =
  | { op: 'add' | 'replace' | 'test'; path: string; value: unknown }
  | { op: 'remove'; path: string }
  | { op: 'move' | 'copy'; from: string; path: string };

const tokens = (pointer: string) =>
  pointer === '' ? [] : pointer.replace(/^\//, '').split('/').map((t) => t.replace(/~1/g, '/').replace(/~0/g, '~'));

const clone = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

function parentOf(doc: any, path: string): [any, string] {
  const parts = tokens(path);
  const key = parts.pop()!;
  let node = doc;
  for (const part of parts) {
    if (node === null || typeof node !== 'object' || !(part in node)) throw new Error(`Path not found: ${path}`);
    node = node[part];
  }
  if (node === null || typeof node !== 'object') throw new Error(`Path not found: ${path}`);
  return [node, key];
}

function get(doc: any, path: string) {
  let node = doc;
  for (const part of tokens(path)) {
    if (node === null || typeof node !== 'object' || !(part in node)) throw new Error(`Path not found: ${path}`);
    node = node[part];
  }
  return node;
}

/** Apply operations to a copy of `doc`; throws a readable error on a bad op. */
export function applyPatch<T>(doc: T, ops: PatchOp[]): T {
  if (!Array.isArray(ops)) throw new Error('A JSON Patch must be an array of operations');
  let root: any = clone(doc);
  for (const op of ops) {
    if (op.op === 'test') {
      if (JSON.stringify(get(root, op.path)) !== JSON.stringify(op.value)) throw new Error(`Test failed at ${op.path}`);
      continue;
    }
    const value = op.op === 'move' || op.op === 'copy' ? clone(get(root, op.from)) : clone((op as { value?: unknown }).value);
    if (op.op === 'move') remove(root, op.from);
    if (op.path === '') {
      if (op.op === 'remove') throw new Error('Cannot remove the whole spec');
      root = value;
      continue;
    }
    if (op.op === 'remove') remove(root, op.path);
    else if (op.op === 'replace') {
      const [parent, key] = parentOf(root, op.path);
      if (!(key in parent)) throw new Error(`Path not found: ${op.path}`);
      parent[key] = value;
    } else if (op.op === 'add' || op.op === 'move' || op.op === 'copy') {
      const [parent, key] = parentOf(root, op.path);
      if (Array.isArray(parent)) {
        const index = key === '-' ? parent.length : Number(key);
        if (!(index >= 0 && index <= parent.length)) throw new Error(`Bad array index: ${op.path}`);
        parent.splice(index, 0, value);
      } else parent[key] = value;
    } else throw new Error(`Unknown patch op: ${(op as { op: string }).op}`);
  }
  return root;
}

function remove(root: any, path: string) {
  const [parent, key] = parentOf(root, path);
  if (!(key in parent)) throw new Error(`Path not found: ${path}`);
  if (Array.isArray(parent)) parent.splice(Number(key), 1);
  else delete parent[key];
}
