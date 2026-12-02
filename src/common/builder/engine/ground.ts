/**
 * Getting heights right without the spec knowing them: snapping parts onto
 * the ground or a floor, and settling small decorations that ended up
 * floating or sunk into a floor.
 */
import { parseState } from '../blueprint';
import { isFullCube } from '../materials';
import { unkey, type Grid } from './core';

export type Cell = [number, number, number, string];

const nameOf = (state: string) => parseState(state).name;

/** Plants, carpets and other things that stand on a block and don't count as ground. */
const SOFT = /(^|_)(grass|fern|bush|carpet|sapling|mushroom|petals|litter|wildflowers|roots|sprouts)$|^(poppy|dandelion|cornflower|allium|azure_bluet|oxeye_daisy|lily_of_the_valley|blue_orchid|torchflower|wither_rose|\w+_tulip|snow|tall_grass|large_fern|sunflower|lilac|rose_bush|peony|pitcher_plant)$/;
const SUPPORTED = /_carpet$|_pressure_plate$|rail$|^redstone_wire$|^(soul_|redstone_)?torch$|lantern$|candle$|^flower_pot$|^potted_/;

const isSoft = (state: string) => SOFT.test(nameOf(state));
/** Needs a block below, like a flower, carpet or standing lantern. */
const needsSupport = (state: string) => {
  const { name, props } = parseState(state);
  return (SOFT.test(name) || SUPPORTED.test(name)) && props.hanging !== 'true' && props.half !== 'upper';
};
const isLiquid = (state: string) => /^(water|lava)$/.test(nameOf(state));
/** A whole block (not a plant or decoration), by name. */
const isFull = (name: string) => isFullCube(name) && !SOFT.test(name) && !SUPPORTED.test(name);

/** A solid, non-plant block: what things rest on. */
const solid = (grid: Grid, x: number, y: number, z: number) => {
  const s = grid.get(x, y, z);
  return s !== undefined && !isSoft(s) && !isLiquid(s);
};

/** Top of the ground or floor a column rests on near `y`: up out of a solid, or down to one. */
function surfaceAt(grid: Grid, x: number, y: number, z: number): number | undefined {
  if (solid(grid, x, y, z)) {
    for (let i = 0; i < 24 && solid(grid, x, y + 1, z); i++) y++;
    return y;
  }
  for (let i = 0; i < 96; i++) {
    y--;
    if (solid(grid, x, y, z)) return y;
  }
  return undefined;
}

const columns = (cells: Cell[]) => {
  const cols = new Map<string, Cell[]>();
  for (const c of cells) {
    const k = `${c[0]},${c[2]}`;
    const col = cols.get(k);
    if (col) col.push(c);
    else cols.set(k, [c]);
  }
  return [...cols.values()];
};
const lowest = (col: Cell[]) => col.reduce((a, b) => (b[1] < a[1] ? b : a));

/** Full blocks replace the surface layer (paths, water, foundations); the rest stands on it. */
const restsOn = (top: number, bottom: Cell) => (isFull(nameOf(bottom[3])) ? top : top + 1);

/** "surface": every column follows the ground or floor below it (paths, carpets, flower beds). */
export function snapToSurface(cells: Cell[], grid: Grid): Cell[] {
  return columns(cells).flatMap((col) => {
    const bottom = lowest(col);
    const top = surfaceAt(grid, bottom[0], bottom[1], bottom[2]);
    const dy = top === undefined ? 0 : restsOn(top, bottom) - bottom[1];
    return col.map(([x, y, z, s]): Cell => [x, y + dy, z, s]);
  });
}

/**
 * "ground": the part moves as one onto the typical ground height under it,
 * and the site is leveled: ground above that height is dug out, dips are
 * filled, and liquids get a rim so they don't spill.
 * Returns the moved cells and a finisher to run after they are written.
 */
export function snapToGround(cells: Cell[], grid: Grid): { cells: Cell[]; finish: () => void } {
  const cols = columns(cells);
  const tops = new Map<Cell[], number>();
  for (const col of cols) {
    const b = lowest(col);
    const top = surfaceAt(grid, b[0], b[1], b[2]);
    if (top !== undefined) tops.set(col, top);
  }
  if (!tops.size) return { cells, finish: () => undefined };
  const level = [...tops.values()].sort((a, b) => a - b)[Math.floor(tops.size / 2)];
  const bottomY = Math.min(...cells.map((c) => c[1]));
  const bottomLayer = cells.filter((c) => c[1] === bottomY);
  const full = bottomLayer.filter((c) => isFull(nameOf(c[3]))).length * 2 >= bottomLayer.length;
  const dy = (full ? level : level + 1) - bottomY;

  // The ground's own blocks: surface (grass) and what lies under it (dirt).
  const sample = [...tops].find(([, top]) => top === level) ?? [...tops][0];
  const [sx, , sz] = sample[0][0];
  const surface = grid.get(sx, level, sz) ?? 'dirt';
  const fill = grid.get(sx, level - 1, sz) ?? surface;

  for (const [col, top] of tops) {
    const [x, , z] = col[0];
    for (let y = level + 1; y <= top + 1; y++) grid.delete(x, y, z);
    for (let y = top + 1; y <= level; y++) grid.set(x, y, z, y === level ? surface : fill);
  }
  const moved = cells.map(([x, y, z, s]): Cell => [x, y + dy, z, s]);
  const finish = () => {
    for (const [x, y, z, s] of moved) {
      if (!isLiquid(s)) continue;
      for (const [nx, ny, nz] of [[x + 1, y, z], [x - 1, y, z], [x, y, z + 1], [x, y, z - 1], [x, y - 1, z]]) {
        const n = grid.get(nx, ny, nz);
        if (n === undefined || isSoft(n)) grid.set(nx, ny, nz, ny === level ? surface : fill);
      }
    }
  };
  return { cells: moved, finish };
}

/**
 * Small decorations at a slightly wrong height: one sunk into a floor or the
 * ground is lifted on top (and the hole filled), one floating drops onto what
 * is below it.
 */
export function settleDecorations(grid: Grid) {
  const items: Cell[] = [];
  for (const [k, s] of grid.cells) if (needsSupport(s)) items.push([...unkey(k), s]);
  for (const [x, y, z, s] of items) {
    if (grid.get(x, y, z) !== s) continue;
    const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => grid.get(x + dx, y, z + dz)).filter((n): n is string => !!n && isFull(nameOf(n)));
    if (sides.length >= 3 && grid.get(x, y + 1, z) === undefined) {
      const counts = new Map<string, number>();
      for (const n of sides) counts.set(n, (counts.get(n) ?? 0) + 1);
      grid.set(x, y, z, [...counts].sort((a, b) => b[1] - a[1])[0][0]);
      grid.set(x, y + 1, z, s);
      continue;
    }
    if (grid.get(x, y - 1, z) !== undefined) continue;
    let ny = y - 1;
    while (ny > y - 24 && grid.get(x, ny - 1, z) === undefined) ny--;
    if (grid.get(x, ny - 1, z) === undefined) continue;
    grid.delete(x, y, z);
    grid.set(x, ny, z, s);
  }
}
