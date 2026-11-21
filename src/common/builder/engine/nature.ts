/** Trees, shared by tree parts and building gardens. */
import type { Range, TreeKind, TreeShape } from '../spec';
import { oriented, state } from './core';

type Put = (x: number, y: number, z: number, state: string, keep?: boolean) => void;
type Pick = (x: number, y: number, z: number) => string;

export type TreeOptions = {
  kind?: string;
  shape?: TreeShape;
  /** Trunk height; a range picks one per tree. */
  height?: Range;
  /** Crown radius. */
  width?: Range;
  /** Trunk thickness 1-3. */
  trunk?: number;
  /** 0-1: how far the trunk curves to one side. */
  lean?: number;
  /** Side branches, each with its own small crown. */
  branches?: number;
  roots?: boolean;
  /** 0-1: how full the crown is. */
  density?: number;
  log?: Pick;
  leaves?: Pick;
  /** Hung under the crown: vines, lanterns, spore blossoms. */
  hanging?: Pick;
};

type Preset = Omit<TreeOptions, 'log' | 'leaves' | 'hanging'> & { log: string; leaves: string };

/** Defaults per kind; the vanilla ones match the classic generator. */
const PRESETS: Record<TreeKind, Preset> = {
  oak: { log: 'oak_log', leaves: 'oak_leaves', height: [4, 5] },
  birch: { log: 'birch_log', leaves: 'birch_leaves', height: [5, 6] },
  spruce: { log: 'spruce_log', leaves: 'spruce_leaves', shape: 'layered', height: [7, 9] },
  jungle: { log: 'jungle_log', leaves: 'jungle_leaves', height: [9, 14], trunk: 2, branches: 3 },
  dark_oak: { log: 'dark_oak_log', leaves: 'dark_oak_leaves', height: [6, 8], trunk: 2, width: 4 },
  pale_oak: { log: 'pale_oak_log', leaves: 'pale_oak_leaves', height: [7, 9], trunk: 2, width: 4 },
  cherry: { log: 'cherry_log', leaves: 'cherry_leaves', height: [5, 7], width: [3, 4], branches: 3 },
  acacia: { log: 'acacia_log', leaves: 'acacia_leaves', shape: 'umbrella', height: [5, 7], width: 3, lean: 0.4, branches: 1 },
  mangrove: { log: 'mangrove_log', leaves: 'mangrove_leaves', height: [6, 8], width: 3, roots: true },
  azalea: { log: 'oak_log', leaves: 'flowering_azalea_leaves', height: [3, 4] },
  crimson: { log: 'crimson_stem', leaves: 'nether_wart_block', height: [5, 8], width: 2 },
  warped: { log: 'warped_stem', leaves: 'warped_wart_block', height: [5, 8], width: 2 },
  palm: { log: 'jungle_log', leaves: 'jungle_leaves', shape: 'palm', height: [6, 9], width: 3, lean: 0.3 },
  willow: { log: 'oak_log', leaves: 'oak_leaves', shape: 'weeping', height: [6, 8], width: 4 },
  pine: { log: 'spruce_log', leaves: 'spruce_leaves', shape: 'cone', height: [10, 15], width: 3 },
  poplar: { log: 'birch_log', leaves: 'oak_leaves', shape: 'oval', height: [8, 11], width: 2 },
  dead: { log: 'oak_log', leaves: 'oak_leaves', shape: 'none', height: [4, 7], branches: 3 },
  bush: { log: 'oak_log', leaves: 'oak_leaves', height: 1, width: 2 },
};

/** A tree with its trunk base at x, y, z. */
export function growTree(put: Put, x: number, y: number, z: number, options: TreeOptions | string, random: () => number) {
  const o = typeof options === 'string' ? { kind: options } : options;
  const preset = PRESETS[(o.kind ?? 'oak') as TreeKind] ?? PRESETS.oak;
  const pickRange = (r: Range | undefined, fallback: number) =>
    r === undefined ? fallback : typeof r === 'number' ? r : Math.min(r[0], r[1]) + Math.floor(random() * (Math.abs(r[1] - r[0]) + 1));
  const h = Math.max(1, Math.round(pickRange(o.height ?? preset.height, 5)));
  const shape = o.shape ?? preset.shape ?? 'round';
  const classicR = shape === 'layered' ? Math.max(3, Math.round(h / 3)) : h <= 6 ? 2 : Math.round(h / 3);
  const r = Math.max(1, Math.round(pickRange(o.width ?? preset.width, classicR)));
  const trunk = Math.max(1, Math.min(3, Math.round(o.trunk ?? preset.trunk ?? 1)));
  const lean = Math.max(0, Math.min(1, o.lean ?? preset.lean ?? 0));
  const branches = Math.round(o.branches ?? preset.branches ?? 0);
  const density = Math.max(0.05, Math.min(1, o.density ?? 0.6));
  const hanging = o.hanging;

  const logName: Pick = o.log ?? (() => preset.log);
  const leafState = state(preset.leaves, /_leaves$/.test(preset.leaves) ? { distance: '1', persistent: 'true', waterlogged: 'false' } : undefined);
  const leafName: Pick = o.leaves ?? (() => leafState);
  const log = (lx: number, ly: number, lz: number, axis: 'x' | 'y' | 'z' = 'y') => put(lx, ly, lz, oriented(logName(lx, ly, lz), axis));
  const leaf = (lx: number, ly: number, lz: number) => put(lx, ly, lz, leafName(lx, ly, lz), true);
  const leafCells: [number, number, number][] = [];
  const addLeaf = (lx: number, ly: number, lz: number) => {
    leaf(lx, ly, lz);
    leafCells.push([lx, ly, lz]);
  };
  const keep = (p: number) => p >= 1 || random() < p;

  // Trunk: straight, or curving away in one direction.
  const angle = lean ? random() * Math.PI * 2 : 0;
  const offset = (i: number) => {
    const s = lean * h * 0.6 * (i / h) ** 2;
    return [Math.round(Math.cos(angle) * s), Math.round(Math.sin(angle) * s)];
  };
  const cross = trunk === 3 ? [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] : trunk === 2 ? [[0, 0], [1, 0], [0, 1], [1, 1]] : [[0, 0]];
  let prev = offset(0);
  for (let i = 0; i < h; i++) {
    const [ox, oz] = offset(i);
    for (const [cx, cz] of cross) {
      log(x + ox + cx, y + i, z + oz + cz);
      // Close diagonal steps so the trunk stays connected.
      if (ox !== prev[0] || oz !== prev[1]) log(x + prev[0] + cx, y + i, z + prev[1] + cz);
    }
    prev = [ox, oz];
  }
  const [tx, tz] = offset(h - 1);
  const top = { x: x + tx + (trunk === 2 ? 0.5 : 0), y: y + h - 1, z: z + tz + (trunk === 2 ? 0.5 : 0) };

  if (o.roots ?? preset.roots) {
    const count = 4 + Math.floor(random() * 3);
    for (let n = 0; n < count; n++) {
      const a = (n / count) * Math.PI * 2 + random() * 0.6;
      const len = trunk + 2;
      const rise = Math.min(h - 1, 2 + trunk);
      for (let s = 1; s <= len; s++) {
        const [rx, rz] = [Math.round(x + Math.cos(a) * s), Math.round(z + Math.sin(a) * s)];
        log(rx, y + Math.round(rise * (1 - s / len)), rz, Math.abs(Math.cos(a)) > 0.7 ? 'x' : Math.abs(Math.sin(a)) > 0.7 ? 'z' : 'y');
      }
    }
  }

  /** A ragged squashed ball of leaves. */
  const ball = (cx: number, cy: number, cz: number, rr: number, squash = 0.45) => {
    for (let dy = -Math.ceil(rr * 0.6); dy <= Math.ceil(rr * 0.7); dy++) {
      for (let dz = -rr; dz <= rr; dz++) {
        for (let dx = -rr; dx <= rr; dx++) {
          const d = (dx * dx + dz * dz) / (rr * rr) + (dy * dy) / (rr * rr * squash);
          if (d <= 1 && keep(d < 0.7 ? density / 0.6 : density)) addLeaf(Math.round(cx + dx), cy + dy, Math.round(cz + dz));
        }
      }
    }
  };
  /** A flat ragged disk of leaves. */
  const disk = (cx: number, cy: number, cz: number, rr: number) => {
    for (let dz = -rr; dz <= rr; dz++) {
      for (let dx = -rr; dx <= rr; dx++) {
        const d = Math.hypot(dx, dz) / (rr + 0.4);
        if (d <= 1 && keep(d < 0.75 ? 1 : density)) addLeaf(Math.round(cx + dx), cy, Math.round(cz + dz));
      }
    }
  };

  // Side branches, each ending in a small crown (none for bare trees).
  const branchEnds: [number, number, number][] = [];
  for (let n = 0; n < branches; n++) {
    const a = (n / branches) * Math.PI * 2 + random() * 1.2;
    const by = y + Math.round(h * (0.5 + random() * 0.35));
    const len = Math.max(2, Math.round(r * (0.8 + random() * 0.5)));
    const climb = shape === 'umbrella' ? 0.9 : 0.5;
    let end: [number, number, number] = [x, by, z];
    for (let s = 1; s <= len; s++) {
      const p: [number, number, number] = [Math.round(x + Math.cos(a) * s), by + Math.round(s * climb), Math.round(z + Math.sin(a) * s)];
      log(...p, Math.abs(Math.cos(a)) > Math.abs(Math.sin(a)) ? 'x' : 'z');
      end = p;
    }
    branchEnds.push(end);
  }
  const twig = Math.max(1, Math.round(r * 0.6));

  switch (shape) {
    case 'round':
      if (r <= 2 && !branches) {
        // Small crown: two wide layers around the top of the trunk, two narrow on top.
        for (let i = h - 2; i <= h + 1; i++) {
          const rr = i < h ? r : Math.max(1, r - 1);
          for (let dz = -rr; dz <= rr; dz++) {
            for (let dx = -rr; dx <= rr; dx++) {
              const corner = Math.abs(dx) === rr && Math.abs(dz) === rr;
              if (corner && (rr === 1 || random() < 1.2 - density)) continue;
              if (dx || dz || i >= h) addLeaf(x + tx + dx, y + i, z + tz + dz);
            }
          }
        }
        break;
      }
      ball(top.x, top.y, top.z, r);
      for (const e of branchEnds) ball(e[0], e[1] + 1, e[2], twig);
      if (!branches) {
        // Stubs poking out of a big crown.
        for (const [bx, bz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (random() < 0.5) continue;
          for (let i = 1; i <= Math.max(1, Math.floor(r / 2)); i++) log(x + tx + bx * i, top.y - 1, z + tz + bz * i, bx ? 'x' : 'z');
        }
      }
      break;
    case 'oval':
      ball(top.x, top.y - Math.round(r * 0.8), top.z, r, 4);
      break;
    case 'cone': {
      const start = Math.max(1, Math.round(h * 0.25));
      for (let i = start; i <= h + 1; i++) {
        const rr = (r + 0.5) * (1 - (i - start) / (h + 2 - start));
        const [ox, oz] = offset(Math.min(i, h - 1));
        for (let dz = -Math.ceil(rr); dz <= rr; dz++) {
          for (let dx = -Math.ceil(rr); dx <= rr; dx++) {
            const d = Math.hypot(dx, dz) / (rr + 0.3);
            if (d <= 1 && (dx || dz || i >= h) && keep(d < 0.7 ? 1 : density + 0.2)) addLeaf(x + ox + dx, y + i, z + oz + dz);
          }
        }
      }
      break;
    }
    case 'layered':
      // Rings shrink towards the top, alternating wide and narrow.
      for (let i = 2; i < h; i++) {
        const fromTop = h - i;
        const rr = fromTop % 2 ? Math.min(r, 1 + Math.floor(fromTop / 3)) : Math.max(1, Math.floor(fromTop / 4));
        for (let dz = -rr; dz <= rr; dz++) {
          for (let dx = -rr; dx <= rr; dx++) if ((dx || dz) && Math.abs(dx) + Math.abs(dz) <= rr) addLeaf(x + tx + dx, y + i, z + tz + dz);
        }
      }
      addLeaf(x + tx, y + h, z + tz);
      break;
    case 'umbrella':
      disk(top.x, top.y + 1, top.z, r);
      disk(top.x, top.y + 2, top.z, Math.max(1, r - 2));
      for (const e of branchEnds) {
        disk(e[0], e[1] + 1, e[2], twig + 1);
        disk(e[0], e[1] + 2, e[2], Math.max(1, twig - 1));
      }
      break;
    case 'palm': {
      const fronds = 6 + Math.floor(random() * 3);
      const len = Math.max(3, r + 2);
      addLeaf(Math.round(top.x), top.y + 1, Math.round(top.z));
      for (let n = 0; n < fronds; n++) {
        const a = (n / fronds) * Math.PI * 2 + random() * 0.4;
        for (let s = 1; s <= len; s++) {
          const t = s / len;
          addLeaf(Math.round(top.x + Math.cos(a) * s), top.y + 1 + Math.round(t * 1.5 - t * t * len * 0.8), Math.round(top.z + Math.sin(a) * s));
        }
      }
      break;
    }
    case 'weeping': {
      ball(top.x, top.y, top.z, r, 0.35);
      for (const e of branchEnds) ball(e[0], e[1] + 1, e[2], twig, 0.35);
      // Curtains hanging from the underside of the crown's outer edge.
      const lowest = new Map<string, [number, number, number]>();
      for (const c of leafCells) {
        const k = `${c[0]},${c[2]}`;
        if (c[1] < (lowest.get(k)?.[1] ?? Infinity)) lowest.set(k, c);
      }
      for (const [lx, ly, lz] of lowest.values()) {
        if (Math.hypot(lx - top.x, lz - top.z) < r - 1.5 || !keep(density)) continue;
        const len = 1 + Math.floor(random() * Math.max(2, h * 0.6));
        for (let i = 1; i <= len && ly - i > y; i++) leaf(lx, ly - i, lz);
      }
      break;
    }
    case 'none':
      break;
  }

  if (hanging) {
    const taken = new Set(leafCells.map(([lx, ly, lz]) => `${lx},${ly},${lz}`));
    for (const [lx, ly, lz] of leafCells) {
      if (taken.has(`${lx},${ly - 1},${lz}`) || random() > 0.15) continue;
      const first = hanging(lx, ly - 1, lz);
      const len = /lantern|blossom|bell/.test(first) ? 1 : 1 + Math.floor(random() * 3);
      for (let i = 1; i <= len && ly - i > y; i++) put(lx, ly - i, lz, i === 1 ? first : hanging(lx, ly - i, lz), true);
    }
  }
}
