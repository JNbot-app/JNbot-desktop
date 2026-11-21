/** Foundations, floors, walls and facades (bays, frames, windows, doors). */
import { family } from '../materials';
import type { WindowType } from '../spec';
import { DIRS, DIR_LIST, DIR_SIDE, axisOf, ccw, opposite, oriented, state, type Dir } from './core';
import type { Ctx, Facade } from './context';
import { has, type Vol } from './layout';

type Cell = { x: number; z: number; normals: Dir[]; perim: boolean };
type Segment = { n: Dir; t: Dir; cells: Cell[] };

/** Window width × height per type (clipped to the bay and the floor). */
const WINDOW_SIZE: Record<WindowType, [number, number]> = {
  single: [1, 2], double: [2, 2], tall: [1, 3], wide: [3, 2], arched: [3, 3], slit: [1, 2], none: [0, 0],
};

export function footprintCells(v: Vol): Cell[] {
  const cells: Cell[] = [];
  for (let lz = 0; lz < v.d; lz++) {
    for (let lx = 0; lx < v.w; lx++) {
      if (!v.inside[lx + lz * v.w]) continue;
      const x = v.x0 + lx, z = v.z0 + lz;
      const normals = DIR_LIST.filter((d) => !has(v, x + DIRS[d][0], z + DIRS[d][1]));
      // Framed shapes also treat inner (concave) corners as perimeter posts.
      const diag = [[1, 1], [1, -1], [-1, 1], [-1, -1]].some(([dx, dz]) => !has(v, x + dx, z + dz));
      cells.push({ x, z, normals, perim: normals.length > 0 || (v.framed && diag) });
    }
  }
  return cells;
}

/** Straight wall runs: contiguous perimeter cells sharing one outward normal. */
function segments(cells: Cell[]): Segment[] {
  const groups = new Map<string, Cell[]>();
  for (const c of cells) {
    if (c.normals.length !== 1) continue;
    const n = c.normals[0];
    const k = `${n}:${axisOf(n) === 'z' ? c.z : c.x}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(c);
  }
  const out: Segment[] = [];
  for (const [k, list] of groups) {
    const n = k.split(':')[0] as Dir;
    const t: Dir = axisOf(n) === 'z' ? 'east' : 'south';
    const along = (c: Cell) => (t === 'east' ? c.x : c.z);
    list.sort((a, b) => along(a) - along(b));
    let run: Cell[] = [];
    for (const c of list) {
      if (run.length && along(c) !== along(run[run.length - 1]) + 1) {
        out.push({ n, t, cells: run });
        run = [];
      }
      run.push(c);
    }
    if (run.length) out.push({ n, t, cells: run });
  }
  return out;
}

export function buildVolume(ctx: Ctx, v: Vol) {
  const m = v.mats;
  const put = (x: number, y: number, z: number, s: string) => ctx.put(v, x, y, z, s);
  const cells = footprintCells(v);

  for (const c of cells) put(c.x, v.y0 - 1, c.z, m.pick('foundation', c.x, v.y0 - 1, c.z));
  for (let k = 0; k <= v.floors; k++) {
    const y = v.y0 + k * v.fh;
    for (const c of cells) if (!c.perim) put(c.x, y, c.z, m.pick('floor', c.x, y, c.z));
  }

  for (const c of cells) {
    if (!c.perim || (v.framed && c.normals.length === 1)) continue;
    for (let y = v.y0; y <= v.yTop; y++) {
      put(c.x, y, c.z, y === v.y0 ? m.pick('foundation', c.x, y, c.z)
        : v.framed ? oriented(m.main('frame'), 'y') : m.pick('wall', c.x, y, c.z));
    }
  }

  // Each side gets one door at most, on its longest run.
  const segs = segments(cells);
  const doorSeg = new Map<Dir, Segment>();
  for (const s of segs) {
    if ((doorSeg.get(s.n)?.cells.length ?? 0) < s.cells.length) doorSeg.set(s.n, s);
  }
  for (const s of segs) {
    const f = ctx.facade(v, DIR_SIDE[s.n]);
    const door = f.door !== 'none' && doorSeg.get(s.n) === s;
    if (v.shape === 'rect' || v.shape === 'L') baySegment(ctx, v, s, f, door);
    else roundSegment(ctx, v, s, f, door);
  }
}

function baySegment(ctx: Ctx, v: Vol, seg: Segment, f: Facade, withDoor: boolean) {
  const m = v.mats;
  const put = (x: number, y: number, z: number, s: string) => ctx.put(v, x, y, z, s);
  const [nx, nz] = DIRS[seg.n];
  const inset = v.framed ? 1 : 0;
  const L = seg.cells.length;
  const bayWidth = ctx.style.bayWidth;
  const nb = Math.max(1, Math.min(L, f.bays ?? Math.round((L + 1) / (bayWidth + 1))));
  const pillars = new Set<number>();
  if (v.framed) for (let k = 1; k < nb; k++) pillars.add(Math.round((k * (L + 1)) / nb) - 1);

  // Frame, beams and (recessed) wall panels.
  const beam = oriented(m.main('frame'), axisOf(seg.t));
  seg.cells.forEach(({ x, z }, i) => {
    for (let k = 0; k < v.floors; k++) {
      const yb = v.y0 + k * v.fh;
      put(x, yb, z, k === 0 ? m.pick('foundation', x, yb, z) : v.framed ? beam : m.pick('wall', x, yb, z));
      for (let r = 1; r < v.fh; r++) {
        const y = yb + r;
        if (pillars.has(i)) put(x, y, z, oriented(m.main('frame'), 'y'));
        put(x - nx * inset, y, z - nz * inset, m.pick('wall', x, y, z));
      }
    }
    put(x, v.yTop, z, v.framed ? beam : m.pick('wall', x, v.yTop, z));
  });

  // Bays between the pillars.
  const bays: [number, number][] = [];
  let start = 0;
  for (let i = 0; i <= L; i++) {
    if (i === L || pillars.has(i)) {
      if (i > start) bays.push([start, i]);
      start = i + 1;
    }
  }
  const doorBay = Math.floor(bays.length / 2);
  bays.forEach(([s, e], b) => {
    const bayCells = seg.cells.slice(s, e);
    for (let k = 0; k < v.floors; k++) {
      const opening = { ctx, v, seg, cells: bayCells, yb: v.y0 + k * v.fh, inset, bias: Math.sign(s + e - 1 - (L - 1)) };
      if (k === 0 && withDoor && b === doorBay) door(opening, f.door === 'double' ? 2 : 1);
      else window(opening, f.window, f.shutters);
    }
  });
}

/** Curved/diagonal shapes: no bays, windows centered on each straight run. */
function roundSegment(ctx: Ctx, v: Vol, seg: Segment, f: Facade, withDoor: boolean) {
  const L = seg.cells.length;
  const mid = Math.floor((L - 1) / 2);
  const picks = L <= 3 ? [mid] : seg.cells.map((_, i) => i).filter((i) => (i - mid) % 3 === 0);
  for (let k = 0; k < v.floors; k++) {
    for (const i of picks) {
      const opening = { ctx, v, seg, cells: [seg.cells[i]], yb: v.y0 + k * v.fh, inset: 0, bias: 0 };
      if (k === 0 && withDoor && i === mid) door(opening, 1);
      else window(opening, f.window, false);
    }
  }
}

/** `bias`: which way to round an off-center opening (towards the wall's middle). */
type Opening = { ctx: Ctx; v: Vol; seg: Segment; cells: Cell[]; yb: number; inset: number; bias: number };

/** First index of a `width` opening centered in `cells`. */
const centered = (o: Opening, width: number) => {
  const spare = o.cells.length - width;
  return o.bias > 0 ? Math.floor(spare / 2) : Math.ceil(spare / 2);
};

/** The wall plane cell and the cell just outside it for a facade cell. */
const planes = (o: Opening, c: Cell) => {
  const [nx, nz] = DIRS[o.seg.n];
  const out = 1 - o.inset;
  return {
    wall: [c.x - nx * o.inset, c.z - nz * o.inset] as const,
    outer: [c.x + nx * out, c.z + nz * out] as const,
  };
};

function window(o: Opening, type: WindowType, shutters: boolean) {
  const { v, seg } = o;
  const m = v.mats;
  const put = (x: number, y: number, z: number, s: string) => o.ctx.put(v, x, y, z, s);
  const [w0, h0] = WINDOW_SIZE[type];
  const ww = Math.min(w0, o.cells.length);
  const rows = v.fh - 1;
  const wh = Math.min(h0, Math.max(1, rows - 1));
  if (!ww || !wh) return;
  const top = rows - 1 >= wh ? rows - 1 : rows;
  const bottom = top - wh + 1;
  const first = centered(o, ww);
  const trim = family(m.main('trim'));
  const inward = opposite(seg.n);

  for (let i = 0; i < ww; i++) {
    const c = o.cells[first + i];
    const { wall, outer } = planes(o, c);
    for (let r = bottom; r <= top; r++) {
      const arch = type === 'arched' && r === top && (i === 0 || i === ww - 1) && ww >= 3;
      put(wall[0], o.yb + r, wall[1], arch
        ? state(trim.stairs, { facing: i === 0 ? opposite(seg.t) : seg.t, half: 'top', shape: 'straight' })
        : m.main('window'));
    }
    if (type === 'slit') continue;
    if (trim.trapdoor && bottom - 1 >= 1) {
      put(outer[0], o.yb + bottom - 1, outer[1], state(trim.trapdoor, { facing: seg.n, half: 'top', open: 'false' }));
    }
    // Timber frames already have a beam above every window.
    if (!v.framed && top + 1 <= rows) {
      put(outer[0], o.yb + top + 1, outer[1], state(trim.stairs, { facing: inward, half: 'top', shape: 'straight' }));
    }
  }

  // Shutters only where wall stays visible beside them.
  if (shutters && trim.trapdoor && ww < 3 && o.cells.length >= ww + 4) {
    for (const i of [first - 1, first + ww]) {
      const c = o.cells[i];
      if (!c) continue;
      const { outer } = planes(o, c);
      for (let r = bottom; r <= top; r++) {
        put(outer[0], o.yb + r, outer[1], state(trim.trapdoor, { facing: seg.n, half: 'bottom', open: 'true' }));
      }
    }
  }
}

function door(o: Opening, width: number) {
  const { v, seg } = o;
  const m = v.mats;
  const rows = v.fh - 1;
  if (rows < 2) return;
  const put = (x: number, y: number, z: number, s: string) => o.ctx.put(v, x, y, z, s);
  const dw = Math.min(width, o.cells.length);
  const first = centered(o, dw);
  const facing = opposite(seg.n);
  const trim = family(m.main('trim'));
  const outer: [number, number][] = [];
  for (let i = 0; i < dw; i++) {
    const c = o.cells[first + i];
    const p = planes(o, c);
    // The door on the entering player's left hinges left (double doors mirror).
    const leftward = seg.t === ccw(facing) ? i === dw - 1 : i === 0;
    const hinge = dw === 2 && !leftward ? 'right' : 'left';
    for (const half of ['lower', 'upper']) {
      put(p.wall[0], o.yb + (half === 'lower' ? 1 : 2), p.wall[1],
        state(m.main('door'), { facing, half, hinge, open: 'false', powered: 'false' }));
    }
    if (!v.framed && rows >= 3) put(p.outer[0], o.yb + 3, p.outer[1], state(trim.stairs, { facing, half: 'top', shape: 'straight' }));
    outer.push([p.outer[0], p.outer[1]]);
  }
  o.ctx.doors.push({ vol: v, outer, n: seg.n, t: seg.t, y: o.yb });
}
