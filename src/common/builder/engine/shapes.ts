/** Rasterizers: geometric parts → sets of cell keys in the part's frame. */
import type { BlobPart, CylinderPart, EllipsoidPart, TorusPart, Vec3 } from '../spec';
import { key, unkey } from './core';

export type Cells = Set<number>;

const MAX_SCAN = 8_000_000;

/** Refuse shapes so large they would freeze the app. */
function guard(...extent: number[]) {
  if (extent.reduce((a, b) => a * Math.max(1, b), 1) > MAX_SCAN) throw new Error('A part is too large (keep shapes under ~200 blocks across)');
}

export function box(from: Vec3, to: Vec3): Cells {
  const lo = from.map((c, i) => Math.round(Math.min(c, to[i])));
  const hi = from.map((c, i) => Math.round(Math.max(c, to[i])));
  guard(hi[0] - lo[0] + 1, hi[1] - lo[1] + 1, hi[2] - lo[2] + 1);
  const cells: Cells = new Set();
  for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) cells.add(key(x, y, z));
  return cells;
}

export function ellipsoid({ center: [cx, cy, cz], radius, half }: EllipsoidPart): Cells {
  const [rx, ry, rz] = (Array.isArray(radius) ? radius : [radius, radius, radius]).map((r) => Math.max(0, r) + 0.4);
  guard(2 * rx, 2 * ry, 2 * rz);
  const cells: Cells = new Set();
  const [x0, y0, z0] = [Math.round(cx), Math.round(cy), Math.round(cz)];
  for (let dy = half === 'top' ? 0 : -Math.floor(ry); dy <= (half === 'bottom' ? 0 : Math.floor(ry)); dy++) {
    for (let dz = -Math.floor(rz); dz <= rz; dz++) {
      for (let dx = -Math.floor(rx); dx <= rx; dx++) {
        if ((dx / rx) ** 2 + (dy / ry) ** 2 + (dz / rz) ** 2 <= 1) cells.add(key(x0 + dx, y0 + dy, z0 + dz));
      }
    }
  }
  return cells;
}

/** Inside a circle or regular polygon of radius r around the axis. */
function inSection(a: number, b: number, r: number, sides?: number) {
  const [x, y] = [Math.abs(a), Math.abs(b)];
  if (sides === 4) return Math.max(x, y) <= r + 0.01;
  if (sides === 8) return Math.max(x, y, (x + y) * Math.SQRT1_2) <= r + 0.3;
  if (sides === 6) return Math.max(x * 0.866 + y * 0.5, y) <= r + 0.3;
  return x * x + y * y <= (r + 0.4) ** 2;
}

/** Map (cross-section a, b; distance h along the axis) to a cell. */
const along = (axis: 'x' | 'y' | 'z' | undefined, [bx, by, bz]: number[], a: number, h: number, b: number) =>
  axis === 'x' ? key(bx + h, by + a, bz + b) : axis === 'z' ? key(bx + a, by + b, bz + h) : key(bx + a, by + h, bz + b);

export function cylinder({ base, radius, radiusTop, height, axis, sides }: CylinderPart): Cells {
  const len = Math.max(1, Math.round(height));
  const reach = Math.ceil(Math.max(radius, radiusTop ?? radius) + 1);
  guard(len, 2 * reach, 2 * reach);
  const b = base.map(Math.round);
  const cells: Cells = new Set();
  for (let h = 0; h < len; h++) {
    const r = radius + ((radiusTop ?? radius) - radius) * (len > 1 ? h / (len - 1) : 0);
    for (let a = -reach; a <= reach; a++) {
      for (let c = -reach; c <= reach; c++) if (inSection(a, c, r, sides)) cells.add(along(axis, b, a, h, c));
    }
  }
  return cells;
}

export function torus({ center, radius, thickness, axis }: TorusPart): Cells {
  const reach = Math.ceil(radius + thickness + 1);
  const t = Math.ceil(thickness + 1);
  guard(2 * reach, 2 * reach, 2 * t);
  const c = center.map(Math.round);
  const cells: Cells = new Set();
  for (let a = -reach; a <= reach; a++) {
    for (let b = -reach; b <= reach; b++) {
      const ring = Math.hypot(a, b) - radius;
      for (let h = -t; h <= t; h++) {
        if (ring * ring + h * h <= (thickness + 0.3) ** 2) cells.add(along(axis, c, a, h, b));
      }
    }
  }
  return cells;
}

/** Catmull-Rom point on the curve through p0..p3 between p1 and p2. */
function spline(p0: number[], p1: number[], p2: number[], p3: number[], t: number) {
  const t2 = t * t, t3 = t2 * t;
  return p1.map((_, i) =>
    0.5 * (2 * p1[i] + (-p0[i] + p2[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3));
}

function stamp(cells: Cells, [px, py, pz]: number[], r: number) {
  if (r <= 0.6) {
    cells.add(key(Math.round(px), Math.round(py), Math.round(pz)));
    return;
  }
  const n = Math.ceil(r);
  for (let x = Math.floor(px - n); x <= px + n; x++) {
    for (let y = Math.floor(py - n); y <= py + n; y++) {
      for (let z = Math.floor(pz - n); z <= pz + n; z++) {
        if ((x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2 <= r * r) cells.add(key(x, y, z));
      }
    }
  }
}

/** A smooth curve through the points, thick by a radius per point (or one for all). */
export function tube(points: Vec3[], radius: number | number[]): Cells {
  const radii = Array.isArray(radius) ? radius : points.map(() => radius);
  const cells: Cells = new Set();
  let scanned = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)];
    const steps = Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]) * 3) + 1;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const r = Math.max(0, radii[i] + (radii[i + 1] - radii[i]) * t);
      scanned += (2 * r + 1) ** 3;
      if (scanned > MAX_SCAN * 4) throw new Error('A tube is too thick or too long');
      stamp(cells, spline(p0, p1, p2, p3, t), r);
    }
  }
  return cells;
}

/** Balls melted together into one smooth mass (metaballs with compact support). */
export function blob({ balls }: BlobPart): Cells {
  const reach = balls.map(([x, y, z, r]) => [x, y, z, Math.max(0.5, r) * 1.5] as const);
  const lo = [0, 1, 2].map((i) => Math.floor(Math.min(...reach.map((b) => b[i] - b[3]))));
  const hi = [0, 1, 2].map((i) => Math.ceil(Math.max(...reach.map((b) => b[i] + b[3]))));
  guard(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  // A lone ball crosses the threshold exactly at its radius: (1 - 1/1.5²)³.
  const threshold = (1 - 1 / 2.25) ** 3;
  const cells: Cells = new Set();
  for (let x = lo[0]; x <= hi[0]; x++) {
    for (let y = lo[1]; y <= hi[1]; y++) {
      for (let z = lo[2]; z <= hi[2]; z++) {
        let field = 0;
        for (const [bx, by, bz, R] of reach) {
          const q = ((x - bx) ** 2 + (y - by) ** 2 + (z - bz) ** 2) / (R * R);
          if (q < 1) field += (1 - q) ** 3;
        }
        if (field >= threshold) cells.add(key(x, y, z));
      }
    }
  }
  return cells;
}

/** A filled flat polygon (fan from the first point), one block thick. */
export function sheet(points: Vec3[]): Cells {
  const cells: Cells = new Set();
  const [a] = points;
  for (let i = 1; i < points.length - 1; i++) {
    const b = points[i], c = points[i + 1];
    const edge = Math.max(...[[a, b], [b, c], [c, a]].map(([p, q]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])));
    const n = Math.ceil(edge * 2) + 1;
    guard(n, n);
    for (let u = 0; u <= n; u++) {
      for (let v = 0; u + v <= n; v++) {
        const [s, t] = [u / n, v / n];
        cells.add(key(...(a.map((ac, k) => Math.round(ac + (b[k] - ac) * s + (c[k] - ac) * t)) as Vec3)));
      }
    }
  }
  return cells;
}

/** Keep only the outer shell of a cell set, `thickness` cells deep. */
export function shell(cells: Cells, thickness: number): Cells {
  const dist = new Map<number, number>();
  let frontier: number[] = [];
  const NEIGHBORS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const around = (k: number) => {
    const [x, y, z] = unkey(k);
    return NEIGHBORS.map(([dx, dy, dz]) => key(x + dx, y + dy, z + dz));
  };
  for (const k of cells) {
    if (around(k).some((n) => !cells.has(n))) {
      dist.set(k, 1);
      frontier.push(k);
    }
  }
  for (let d = 2; d <= thickness && frontier.length; d++) {
    const next: number[] = [];
    for (const k of frontier) {
      for (const n of around(k)) {
        if (cells.has(n) && !dist.has(n)) {
          dist.set(n, d);
          next.push(n);
        }
      }
    }
    frontier = next;
  }
  return new Set(dist.keys());
}
