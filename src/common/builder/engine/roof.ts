/** Roofs from the volume's height field: stairs on slopes, slabs on shallow roofs and ridges. */
import { family } from '../materials';
import { DIRS, DIR_LIST, state, type Dir } from './core';
import type { Ctx } from './context';
import { has, roofExact, roofY, type Vol } from './layout';
import { footprintCells } from './walls';

const DIAGONALS: [number, number, Dir][] = [
  [1, 1, 'south'], [1, -1, 'north'], [-1, 1, 'south'], [-1, -1, 'north'],
];

export function buildRoof(ctx: Ctx, v: Vol) {
  if (v.roof.type === 'flat') return flatRoof(ctx, v);
  const put = (x: number, y: number, z: number, s: string) => ctx.put(v, x, y, z, s);
  const f = v.field;
  const slabs = v.roof.pitch < 1 && v.roof.type !== 'gambrel';

  for (let lz = 0; lz < f.d; lz++) {
    for (let lx = 0; lx < f.w; lx++) {
      if (!f.inD[lx + lz * f.w]) continue;
      const x = lx + f.x0, z = lz + f.z0;
      const exact = roofExact(v, x, z)!;
      const fam = family(v.mats.pick('roof', x, Math.floor(exact), z));

      if (slabs) {
        const halves = Math.floor(exact * 2 + 1e-6);
        put(x, Math.floor(halves / 2), z, state(fam.slab, { type: halves % 2 ? 'top' : 'bottom' }));
        continue;
      }

      const y = roofY(v, x, z)!;
      let up: Dir | undefined;
      let best = y;
      let lowest = y;
      for (const d of DIR_LIST) {
        const ny = roofY(v, x + DIRS[d][0], z + DIRS[d][1]);
        if (ny === undefined) continue;
        if (ny > best) [best, up] = [ny, d];
        lowest = Math.min(lowest, ny);
      }
      // Hip lines and corners only rise diagonally; the stair solver turns these into outer corners.
      if (!up) up = DIAGONALS.find(([dx, dz]) => (roofY(v, x + dx, z + dz) ?? -Infinity) > y)?.[2];
      put(x, y, z, up ? state(fam.stairs, { facing: up, half: 'bottom', shape: 'straight' }) : state(fam.slab, { type: 'bottom' }));
      // Close steep steps so the roof has no gaps.
      for (let yy = lowest + 1; yy < y; yy++) put(x, yy, z, fam.full);
    }
  }

  gableEnds(ctx, v);
}

/** Fill wall columns up to the roof (gable triangles), with a small attic window. */
function gableEnds(ctx: Ctx, v: Vol) {
  const m = v.mats;
  const cells = footprintCells(v).filter((c) => c.perim);
  for (const c of cells) {
    const top = roofY(v, c.x, c.z)!;
    for (let y = v.yTop + 1; y < top; y++) ctx.put(v, c.x, y, c.z, m.pick('wall', c.x, y, c.z));
  }
  if (v.roof.type !== 'gable' && v.roof.type !== 'gambrel') return;
  // Attic window in the middle of each gable end that is tall enough.
  const ends = v.roof.axis === 'x' ? [v.x0, v.x0 + v.w - 1] : [v.z0, v.z0 + v.d - 1];
  for (const end of ends) {
    const mid = v.roof.axis === 'x' ? v.z0 + Math.floor(v.d / 2) : v.x0 + Math.floor(v.w / 2);
    const [x, z] = v.roof.axis === 'x' ? [end, mid] : [mid, end];
    if (!has(v, x, z)) continue;
    const top = roofY(v, x, z)!;
    if (top - 1 < v.yTop + 4) continue;
    for (let y = v.yTop + 2; y <= v.yTop + 3; y++) ctx.put(v, x, y, z, m.main('window'));
  }
}

function flatRoof(ctx: Ctx, v: Vol) {
  for (const c of footprintCells(v)) {
    if (!c.perim) continue;
    const fam = family(v.mats.pick('roof', c.x, v.yTop + 1, c.z));
    ctx.put(v, c.x, v.yTop + 1, c.z, fam.full);
    if (v.roof.battlements && (c.x + c.z) % 2 === 0) ctx.put(v, c.x, v.yTop + 2, c.z, fam.full);
  }
}

