/**
 * Composes parts into one grid: rasterize each part in its own frame, pick
 * materials, then write its copies (mirror, repeat, scatter, group moves)
 * into the parent with the part's mode. Later parts win.
 */
import { parseState, stateString, type BlueprintEntity } from '../blueprint';
import type { Block, BuildSpec, BuildingPart, Facing, Part, PartBase, Pattern, PixelsPart, TerrainPart, Vec3 } from '../spec';
import { nearestBlock } from '../colors';
import { buildBuilding } from './building';
import { Grid, key, noise3, pickPattern, rng, unkey } from './core';
import { textRows } from './font';
import { snapToGround, snapToSurface, type Cell } from './ground';
import { growTree } from './nature';
import { blob, box, cylinder, ellipsoid, sheet, shell, torus, tube, type Cells } from './shapes';

export type Layer = { grid: Grid; entities: BlueprintEntity[] };

const MAX_WRITES = 6_000_000;

// --- Transforms: integer 2D matrix on (x, z) plus a translation ----------------------

type Transform = { m: [number, number, number, number]; d: Vec3 };
const IDENTITY: Transform = { m: [1, 0, 0, 1], d: [0, 0, 0] };

const compose = (outer: Transform, inner: Transform): Transform => {
  const [a, b, c, d] = outer.m;
  const [e, f, g, h] = inner.m;
  const [ix, iy, iz] = inner.d;
  return {
    m: [a * e + b * g, a * f + b * h, c * e + d * g, c * f + d * h],
    d: [a * ix + b * iz + outer.d[0], iy + outer.d[1], c * ix + d * iz + outer.d[2]],
  };
};

/** Quarter turns clockwise seen from above (north → east). */
const rotation = (degrees = 0): Transform => {
  let t = IDENTITY;
  for (let i = 0; i < (((Math.round(degrees / 90) % 4) + 4) % 4); i++) t = compose({ m: [0, -1, 1, 0], d: [0, 0, 0] }, t);
  return t;
};
const translation = (d: Vec3 = [0, 0, 0]): Transform => ({ m: [1, 0, 0, 1], d: d.map(Math.round) as Vec3 });

const DIR_VEC: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
const turnDir = ([a, b, c, d]: Transform['m'], dir: string) => {
  const v = DIR_VEC[dir];
  if (!v) return dir;
  const [x, z] = [a * v[0] + b * v[1], c * v[0] + d * v[1]];
  return Object.keys(DIR_VEC).find((k) => DIR_VEC[k][0] === x && DIR_VEC[k][1] === z)!;
};

const stateCache = new Map<string, string>();
/** Turn/mirror direction-dependent properties with the transform. */
function transformState(state: string, m: Transform['m']) {
  if (!state.includes('[') || (m[0] === 1 && m[3] === 1)) return state;
  const id = `${m.join()}|${state}`;
  const cached = stateCache.get(id);
  if (cached) return cached;
  const { name, props } = parseState(state);
  const out = { ...props };
  const flipped = m[0] * m[3] - m[1] * m[2] < 0;
  if (props.facing) out.facing = turnDir(m, props.facing);
  if (props.axis && props.axis !== 'y' && m[0] === 0) out.axis = props.axis === 'x' ? 'z' : 'x';
  if (props.hinge && flipped) out.hinge = props.hinge === 'left' ? 'right' : 'left';
  if (props.rotation) {
    // 16 sign/banner/skull directions, 0 = south, clockwise.
    const angle = (Number(props.rotation) * Math.PI) / 8;
    const [vx, vz] = [-Math.sin(angle), Math.cos(angle)];
    const [x, z] = [m[0] * vx + m[1] * vz, m[2] * vx + m[3] * vz];
    out.rotation = String((Math.round((Math.atan2(-x, z) * 8) / Math.PI) + 16) % 16);
  }
  for (const side of ['north', 'south', 'east', 'west']) {
    if (props[side] !== undefined) out[turnDir(m, side)] = props[side];
  }
  const result = stateString(name, out);
  stateCache.set(id, result);
  return result;
}

// --- Materials -------------------------------------------------------------------------

const blockCache = new Map<string, string>();
/** Full state for a block id: namespace dropped, leaves made persistent. */
function finalBlock(name: string) {
  let out = blockCache.get(name);
  if (!out) {
    out = name.replace(/^minecraft:/, '');
    if (/_leaves$/.test(out)) out = stateString(out, { distance: '7', persistent: 'true', waterlogged: 'false' });
    blockCache.set(name, out);
  }
  return out;
}

// --- Scene -----------------------------------------------------------------------------

export function renderScene(spec: BuildSpec, seed: number): Layer {
  const materials = spec.materials ?? {};
  let counter = 0;
  let writes = 0;

  const list = (block: Block | undefined): [string, number][] => {
    if (block === undefined) return [['stone', 1]];
    if (typeof block === 'string') {
      if (block.startsWith('$')) return list(materials[block.slice(1)]);
      return [[nearestBlock(block) ?? block, 1]];
    }
    return block.flatMap(([name, w]) => (name.startsWith('$') ? list(materials[name.slice(1)]).map(([n, v]) => [n, v * w] as [string, number]) : [[nearestBlock(name) ?? name, w] as [string, number]]));
  };
  const pick = (block: Block | undefined, x: number, y: number, z: number, salt: number, pattern?: Pattern) => finalBlock(pickPattern(list(block), x, y, z, salt, pattern));

  /** Blocks for a geometric shape: block, top surface and gradient. */
  const paint = (cells: Cells, part: PartBase, salt: number): Grid => {
    const grid = new Grid();
    const hollow = part.hollow === true ? 1 : typeof part.hollow === 'number' && part.hollow > 0 ? Math.round(part.hollow) : 0;
    const solid = cells;
    if (hollow) cells = shell(cells, hollow);
    let minY = Infinity, maxY = -Infinity;
    for (const k of cells) {
      const y = unkey(k)[1];
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const gradient = part.gradient?.length ? part.gradient : undefined;
    for (const k of cells) {
      const [x, y, z] = unkey(k);
      let block = part.block;
      if (part.top && !solid.has(key(x, y + 1, z))) block = part.top;
      else if (gradient) block = gradient[Math.min(gradient.length - 1, Math.floor(((y - minY) / (maxY - minY + 1)) * gradient.length))];
      grid.set(x, y, z, part.mode === 'carve' ? 'air' : pick(block, x, y, z, salt, part.pattern));
    }
    return grid;
  };

  const render = (part: Part, salt: number): Layer => {
    const entities: BlueprintEntity[] = [];
    switch (part.type) {
      case 'box': return { grid: paint(box(part.from, part.to), part, salt), entities };
      case 'ellipsoid': return { grid: paint(ellipsoid(part), part, salt), entities };
      case 'cylinder': return { grid: paint(cylinder(part), part, salt), entities };
      case 'torus': return { grid: paint(torus(part), part, salt), entities };
      case 'tube': return { grid: paint(tube(part.points, part.radius), part, salt), entities };
      case 'blob': return { grid: paint(blob(part), part, salt), entities };
      case 'sheet': return { grid: paint(sheet(part.points), part, salt), entities };
      case 'pixels': return { grid: pixels(part, part.legend, salt), entities };
      case 'text': return { grid: pixels({ ...part, rows: textRows(part.text) }, { '#': part.block ?? 'stone' }, salt), entities };
      case 'voxels': {
        const grid = new Grid();
        const [px, py, pz] = (part.pos ?? [0, 1, 0]).map(Math.round);
        part.layers.forEach((rows, l) => rows.forEach((row, r) => [...row].forEach((ch, c) => {
          if (ch !== '.' && ch !== ' ') grid.set(px + c, py + l, pz + r, pick(part.legend[ch], px + c, py + l, pz + r, salt, part.pattern));
        })));
        return { grid, entities };
      }
      case 'terrain': return { grid: terrain(part, salt), entities };
      case 'tree': {
        const grid = new Grid();
        const [x, y, z] = (part.pos ?? [0, 1, 0]).map(Math.round);
        const put = (px: number, py: number, pz: number, s: string, keep?: boolean) => {
          if (!keep || !grid.get(px, py, pz)) grid.set(px, py, pz, s);
        };
        const random = rng(salt);
        const kind = Array.isArray(part.kind) ? part.kind[Math.floor(random() * part.kind.length)] : part.kind;
        const blocks = (block?: Block) => (block ? (bx: number, by: number, bz: number) => pick(block, bx, by, bz, salt, part.pattern) : undefined);
        growTree(put, x, y, z, { ...part, kind, log: blocks(part.log), leaves: blocks(part.leaves), hanging: blocks(part.hanging) }, random);
        return { grid, entities };
      }
      case 'block': {
        const grid = new Grid();
        const [x, y, z] = (part.pos ?? [0, 1, 0]).map(Math.round);
        grid.set(x, y, z, part.mode === 'carve' ? 'air' : pick(part.block, x, y, z, salt, part.pattern));
        return { grid, entities };
      }
      case 'building': return building(part, salt);
      case 'group': {
        const layer: Layer = { grid: new Grid(), entities: [] };
        for (const child of part.parts) place(child, layer);
        return layer;
      }
    }
  };

  const pixels = (part: Omit<PixelsPart, 'type' | 'legend'>, legend: Record<string, Block>, salt: number) => {
    const grid = new Grid();
    const [px, py, pz] = (part.pos ?? [0, 1, 0]).map(Math.round);
    const scale = Math.max(1, Math.round(part.scale ?? 1));
    const depth = Math.max(1, Math.round(part.depth ?? 1));
    const at = pixelMapper(part.facing ?? 's');
    const height = part.rows.length;
    part.rows.forEach((row, i) => [...row].forEach((ch, c) => {
      if (ch === '.' || ch === ' ') return;
      for (let sx = 0; sx < scale; sx++) {
        for (let sy = 0; sy < scale; sy++) {
          for (let d = 0; d < depth; d++) {
            const [dx, dy, dz] = at(c * scale + sx, (height - 1 - i) * scale + sy, d);
            const [x, y, z] = [px + dx, py + dy, pz + dz];
            grid.set(x, y, z, pick(legend[ch], x, y, z, salt, part.pattern));
          }
        }
      }
    }));
    return grid;
  };

  const terrain = (part: TerrainPart, salt: number) => {
    const grid = new Grid();
    const [cx, cy, cz] = (part.center ?? [0, 0, 0]).map(Math.round);
    const [sx, sz] = part.size;
    const height = part.height ?? Math.max(2, Math.round(Math.min(sx, sz) / 6));
    const rough = Math.max(0, Math.min(1, part.roughness ?? 0.5));
    const depth = part.depth ?? 0;
    const smooth = (t: number) => t * t * (3 - 2 * t);
    for (let dz = -Math.floor(sz / 2); dz < Math.ceil(sz / 2); dz++) {
      for (let dx = -Math.floor(sx / 2); dx < Math.ceil(sx / 2); dx++) {
        const [x, z] = [cx + dx, cz + dz];
        const n = noise3(x / 6, 0, z / 6, salt);
        const u = (dx + 0.5) / (sx / 2), v = (dz + 0.5) / (sz / 2);
        const rim = part.shape === 'rect' ? Math.max(Math.abs(u), Math.abs(v)) : Math.hypot(u, v) + (noise3(x / 4, 9, z / 4, salt) - 0.5) * 0.3 * rough;
        if (rim > 1) continue;
        const edge = 1 - rim;
        const top = cy + Math.max(0, Math.round(height * smooth(Math.min(1, edge * 2.2)) * (1 - rough + rough * (0.3 + 1.4 * n))));
        const bottom = depth ? cy - Math.round(depth * edge ** 0.6 * (0.7 + 0.6 * noise3(x / 5, 5, z / 5, salt))) : cy;
        for (let y = bottom; y <= top; y++) {
          const block = y === top ? part.top ?? 'grass_block' : y >= top - 3 ? part.block ?? 'dirt' : part.block ?? [['stone', 4], ['andesite', 1], ['tuff', 1]];
          grid.set(x, y, z, pick(block, x, y, z, salt, part.pattern));
        }
      }
    }
    return grid;
  };

  const building = (part: BuildingPart, salt: number): Layer => {
    // Buildings take plain block ids: aliases and colors are resolved here.
    const resolve = (b?: Block): Block | undefined => (b === undefined ? b : list(b));
    const palettes = (p?: Record<string, Block>) => p && Object.fromEntries(Object.entries(p).map(([role, b]) => [role, resolve(b)]));
    const spec = { ...part, palette: palettes(part.palette), volumes: part.volumes.map((v) => ({ ...v, palette: palettes(v.palette) })) };
    // The first part keeps the spec's seed, so a single building rerolls like before.
    const { grid, entities } = buildBuilding(spec as BuildingPart, counter === 1 ? seed : salt);
    const [ox, oy, oz] = (part.pos ?? [0, 0, 0]).map(Math.round);
    const out = new Grid();
    for (const [k, s] of grid.cells) {
      const [x, y, z] = unkey(k);
      out.set(x + ox, y + oy, z + oz, s);
    }
    return { grid: out, entities: entities.map((e) => ({ ...e, pos: [e.pos[0] + ox, e.pos[1] + oy, e.pos[2] + oz] as Vec3 })) };
  };

  /** Render a part and write its copies into the target layer. */
  const place = (part: Part, target: Layer) => {
    const salt = seed * 31 + ++counter * 7919;
    const local = render(part, salt);
    const base = part.type === 'group' ? compose(translation(part.pos), rotation(part.rotate)) : IDENTITY;
    let copies: Transform[] = [base];
    if (part.mirror) {
      const mx: Transform = { m: [-1, 0, 0, 1], d: [0, 0, 0] };
      const mz: Transform = { m: [1, 0, 0, -1], d: [0, 0, 0] };
      const mirrors = part.mirror === 'x' ? [mx] : part.mirror === 'z' ? [mz] : [mx, mz, compose(mx, mz)];
      copies = [...copies, ...mirrors.map((m) => compose(m, base))];
    }
    if (part.repeat) {
      const { count, step = [0, 0, 0], rotate = 0 } = part.repeat;
      copies = copies.flatMap((t) => Array.from({ length: count }, (_, i) =>
        compose(translation(step.map((s) => s * i) as Vec3), compose(rotation(rotate * i), t))));
    }
    if (part.scatter) copies = copies.flatMap((t) => scatter(part, local, t, target, salt));
    const mode = part.mode ?? 'add';
    // Every scattered tree grows on its own.
    const regrow = part.type === 'tree' && copies.length > 1;
    for (const [i, t] of copies.entries()) {
      const copy = regrow && i ? render(part, salt + i * 104729) : local;
      const [a, b, c, d] = t.m;
      writes += copy.grid.cells.size;
      if (writes > MAX_WRITES) throw new Error('The build is too large (too many blocks or copies)');
      let cells: Cell[] = [];
      for (const [k, s] of copy.grid.cells) {
        const [x, y, z] = unkey(k);
        cells.push([a * x + b * z + t.d[0], y + t.d[1], c * x + d * z + t.d[2], transformState(s, t.m)]);
      }
      let finish: (() => void) | undefined;
      const before = cells[0]?.[1];
      if (part.snap === 'surface') cells = snapToSurface(cells, target.grid);
      else if (part.snap === 'ground') ({ cells, finish } = snapToGround(cells, target.grid));
      const shift = before === undefined ? 0 : cells[0][1] - before;
      for (const [x, y, z, s] of cells) {
        const exists = target.grid.get(x, y, z) !== undefined;
        if (mode === 'carve') target.grid.delete(x, y, z);
        else if ((mode === 'fill' && !exists) || (mode === 'paint' && exists) || mode === 'add') target.grid.set(x, y, z, s);
      }
      finish?.();
      if (mode === 'carve') continue;
      for (const e of copy.entities) {
        const [x, y, z] = e.pos;
        target.entities.push({ ...e, pos: [a * x + b * z + t.d[0], y + t.d[1] + shift, c * x + d * z + t.d[2]], facing: e.facing && (turnDir(t.m, e.facing) as typeof e.facing) });
      }
    }
  };

  const root: Layer = { grid: new Grid(), entities: [] };
  for (const part of spec.parts) place(part, root);
  return root;
}

/** Map pixel (column, row from the bottom, depth) to an offset for a picture seen from `facing`. */
function pixelMapper(facing: Facing): (c: number, r: number, d: number) => Vec3 {
  switch (facing) {
    case 'n': return (c, r, d) => [-c, r, d];
    case 'e': return (c, r, d) => [-d, r, -c];
    case 'w': return (c, r, d) => [d, r, c];
    case 'up': return (c, r, d) => [c, -d, -r];
    default: return (c, r, d) => [c, r, -d];
  }
}

/** Blocks scattered copies may stand on. */
const GROUND = /^(grass_block|dirt|coarse_dirt|rooted_dirt|podzol|mycelium|moss_block|sand|red_sand|gravel|snow_block|snow|mud|clay|stone|andesite|diorite|granite|tuff|deepslate|cobblestone|mossy_cobblestone|calcite|terracotta|\w+_terracotta|end_stone|netherrack|\w+_nylium|soul_sand|soul_soil|dirt_path)\b/;

/** Random copies around a point, each standing on whatever the target has below it. */
function scatter(part: Part, local: Layer, t: Transform, target: Layer, salt: number): Transform[] {
  const { count, radius, around = [0, 0], gap, ground = true } = part.scatter!;
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const k of local.grid.cells.keys()) {
    const [x, y, z] = unkey(k);
    const p = [t.m[0] * x + t.m[1] * z + t.d[0], y + t.d[1], t.m[2] * x + t.m[3] * z + t.d[2]];
    lo = lo.map((v, i) => Math.min(v, p[i]));
    hi = hi.map((v, i) => Math.max(v, p[i]));
  }
  if (lo[0] === Infinity) return [];
  const [cx, cz] = [Math.round((lo[0] + hi[0]) / 2), Math.round((lo[2] + hi[2]) / 2)];
  const spacing = gap ?? Math.max(2, hi[0] - lo[0] + 1, hi[2] - lo[2] + 1);
  // Highest block per column, and whether it is natural ground to stand on.
  const tops = new Map<number, [number, string]>();
  if (ground) {
    for (const [k, s] of target.grid.cells) {
      const [x, y, z] = unkey(k);
      const col = key(x, 0, z);
      if (y > (tops.get(col)?.[0] ?? -Infinity)) tops.set(col, [y, s]);
    }
  }
  const random = rng(salt + 101);
  const spots: [number, number][] = [];
  for (let tries = 0; tries < count * 40 && spots.length < count; tries++) {
    const angle = random() * Math.PI * 2;
    const dist = Math.sqrt(random()) * radius;
    const [x, z] = [Math.round(around[0] + Math.cos(angle) * dist), Math.round(around[1] + Math.sin(angle) * dist)];
    if (spots.some(([sx, sz]) => Math.max(Math.abs(sx - x), Math.abs(sz - z)) < spacing)) continue;
    const top = tops.get(key(x, 0, z));
    // Over the void next to other blocks (an island's edge) or on something built: not ground.
    if (top ? !GROUND.test(top[1]) : tops.size > 0) continue;
    spots.push([x, z]);
  }
  return spots.map(([x, z]) => {
    const top = tops.get(key(x, 0, z));
    const dy = top === undefined ? 0 : top[0] + 1 - lo[1];
    return compose(translation([x - cx, dy, z - cz]), t);
  });
}

