/** Massing: place volumes, build their footprints and roof height fields. */
import type { BuildingSpec, Corner, RoofSpec, Side, VolumeSpec } from '../spec';
import { mergePalette, type StylePack } from '../styles';
import { Materials, SIDE_DIR, opposite, DIR_SIDE } from './core';

export type Roof = Required<Pick<RoofSpec, 'type' | 'pitch' | 'overhang' | 'axis'>> & { high: Side; battlements: boolean };

/** Roof surface over the footprint dilated by the overhang. */
export type RoofField = { x0: number; z0: number; w: number; d: number; inD: Uint8Array; exact: Float32Array };

export type Vol = {
  spec: VolumeSpec;
  id: string;
  index: number;
  x0: number;
  z0: number;
  w: number;
  d: number;
  shape: NonNullable<VolumeSpec['shape']>;
  inside: Uint8Array;
  floors: number;
  fh: number;
  /** Ground floor level (the layer below is the foundation). */
  y0: number;
  /** Top beam / ceiling level; the roof starts above it. */
  yTop: number;
  framed: boolean;
  roof: Roof;
  field: RoofField;
  mats: Materials;
  priority: number;
};

export const has = (v: Vol, x: number, z: number) => {
  const lx = x - v.x0, lz = z - v.z0;
  return lx >= 0 && lz >= 0 && lx < v.w && lz < v.d && v.inside[lx + lz * v.w] === 1;
};

export const inRoof = (v: Vol, x: number, z: number) => {
  const f = v.field, lx = x - f.x0, lz = z - f.z0;
  return lx >= 0 && lz >= 0 && lx < f.w && lz < f.d && f.inD[lx + lz * f.w] === 1;
};

/** Exact roof surface height at a column, or undefined outside the roof. */
export const roofExact = (v: Vol, x: number, z: number) =>
  inRoof(v, x, z) ? v.field.exact[x - v.field.x0 + (z - v.field.z0) * v.field.w] : undefined;

export const roofY = (v: Vol, x: number, z: number) => {
  const e = roofExact(v, x, z);
  return e === undefined ? undefined : Math.floor(e + 1e-6);
};

/** Inside the volume's solid envelope (walls up to the roof surface). */
export const inEnvelope = (v: Vol, x: number, y: number, z: number) => {
  if (!has(v, x, z) || y < v.y0 - 1) return false;
  const top = v.roof.type === 'flat' ? v.yTop + (v.roof.battlements ? 2 : 1) : roofY(v, x, z) ?? v.yTop;
  return y <= top;
};

function footprint(spec: VolumeSpec, w: number, d: number): Uint8Array {
  const inside = new Uint8Array(w * d);
  const shape = spec.shape ?? 'rect';
  const [cw, cd] = spec.cut ?? [Math.ceil(w / 2), Math.ceil(d / 2)];
  const corner = spec.cutCorner ?? 'ne';
  const c = Math.max(1, Math.round(Math.min(w, d) * 0.29));
  for (let z = 0; z < d; z++) {
    for (let x = 0; x < w; x++) {
      let ok = true;
      if (shape === 'circle') {
        const dx = (x + 0.5 - w / 2) / (w / 2), dz = (z + 0.5 - d / 2) / (d / 2);
        ok = dx * dx + dz * dz <= 1.0;
      } else if (shape === 'octagon') {
        ok = Math.min(x, w - 1 - x) + Math.min(z, d - 1 - z) >= c;
      } else if (shape === 'L') {
        const inX = corner.includes('e') ? x >= w - cw : x < cw;
        const inZ = corner.includes('n') ? z < cd : z >= d - cd;
        ok = !(inX && inZ);
      }
      inside[x + z * w] = ok ? 1 : 0;
    }
  }
  return inside;
}

function place(spec: VolumeSpec, w: number, d: number, placed: Map<string, Vol>): [number, number] {
  const [ox, oz] = spec.offset ?? [0, 0];
  if (!spec.at) {
    const [x, z] = spec.pos ?? [0, 0];
    return [x + ox, z + oz];
  }
  const [ref, anchor = 'center'] = spec.at.split('.');
  const p = placed.get(ref)!;
  const cx = p.x0 + Math.floor((p.w - w) / 2);
  const cz = p.z0 + Math.floor((p.d - d) / 2);
  // Sides overlap the parent wall by one block so the walls merge.
  const sides: Record<string, [number, number]> = {
    n: [cx, p.z0 - d + 1],
    s: [cx, p.z0 + p.d - 1],
    w: [p.x0 - w + 1, cz],
    e: [p.x0 + p.w - 1, cz],
    center: [cx, cz],
  };
  let at = sides[anchor];
  if (!at && /^[ns][ew]$/.test(anchor)) {
    const corner = anchor as Corner;
    const kx = corner[1] === 'e' ? p.x0 + p.w - 1 : p.x0;
    const kz = corner[0] === 's' ? p.z0 + p.d - 1 : p.z0;
    at = [kx - Math.floor(w / 2), kz - Math.floor(d / 2)];
  }
  const [x, z] = at ?? sides.center;
  return [x + ox, z + oz];
}

function resolveRoof(spec: VolumeSpec, style: StylePack, w: number, d: number): Roof {
  const round = spec.shape === 'circle' || spec.shape === 'octagon';
  const fallback = round && ['gable', 'hip', 'gambrel', 'lean_to'].includes(style.roof.type) ? 'cone' : style.roof.type;
  const type = spec.roof?.type ?? fallback;
  const attached = spec.at?.split('.')[1];
  const high = spec.roof?.high ?? (attached && attached.length === 1 ? DIR_SIDE[opposite(SIDE_DIR[attached as Side])] : 'n');
  return {
    type,
    pitch: spec.roof?.pitch ?? (type === 'cone' ? Math.max(style.roof.pitch, 1.5) : style.roof.pitch),
    overhang: type === 'flat' || type === 'dome' ? 0 : spec.roof?.overhang ?? style.roof.overhang,
    axis: spec.roof?.axis ?? (w >= d ? 'x' : 'z'),
    high,
    battlements: spec.roof?.battlements ?? false,
  };
}

function roofField(v: Omit<Vol, 'field' | 'priority'>): RoofField {
  const { roof } = v;
  const o = roof.overhang;
  const round = v.shape === 'circle' || v.shape === 'octagon';
  const f = { x0: v.x0 - o, z0: v.z0 - o, w: v.w + 2 * o, d: v.d + 2 * o };
  const n = f.w * f.d;
  const inD = new Uint8Array(n);
  for (let lz = 0; lz < f.d; lz++) {
    for (let lx = 0; lx < f.w; lx++) {
      const x = lx + f.x0, z = lz + f.z0;
      let hit = false;
      for (let dz = -o; dz <= o && !hit; dz++) {
        for (let dx = -o; dx <= o && !hit; dx++) {
          if (round && dx * dx + dz * dz > (o + 0.5) ** 2) continue;
          hit = has(v as Vol, x + dx, z + dz);
        }
      }
      inD[lx + lz * f.w] = hit ? 1 : 0;
    }
  }
  const at = (lx: number, lz: number) => lx >= 0 && lz >= 0 && lx < f.w && lz < f.d && inD[lx + lz * f.w] === 1;

  // Distance (in cells, edge = 1) used by sloped roofs.
  const dist = new Float32Array(n);
  if (roof.type === 'hip' || roof.type === 'pyramid') {
    // Chessboard distance transform: hips at 45°, valleys on L-shapes.
    for (let i = 0; i < n; i++) dist[i] = inD[i] ? 1e9 : 0;
    const get = (lx: number, lz: number) => (at(lx, lz) ? dist[lx + lz * f.w] : 0);
    for (let lz = 0; lz < f.d; lz++) {
      for (let lx = 0; lx < f.w; lx++) {
        if (!inD[lx + lz * f.w]) continue;
        dist[lx + lz * f.w] = Math.min(dist[lx + lz * f.w], get(lx - 1, lz - 1) + 1, get(lx, lz - 1) + 1, get(lx + 1, lz - 1) + 1, get(lx - 1, lz) + 1);
      }
    }
    for (let lz = f.d - 1; lz >= 0; lz--) {
      for (let lx = f.w - 1; lx >= 0; lx--) {
        if (!inD[lx + lz * f.w]) continue;
        dist[lx + lz * f.w] = Math.min(dist[lx + lz * f.w], get(lx + 1, lz + 1) + 1, get(lx, lz + 1) + 1, get(lx - 1, lz + 1) + 1, get(lx + 1, lz) + 1);
      }
    }
  } else {
    // Count cells to the edge along the slope direction.
    const run = (lx: number, lz: number, dx: number, dz: number) => {
      let k = 0;
      while (at(lx + dx * k, lz + dz * k)) k++;
      return k;
    };
    for (let lz = 0; lz < f.d; lz++) {
      for (let lx = 0; lx < f.w; lx++) {
        if (!inD[lx + lz * f.w]) continue;
        let d: number;
        if (roof.type === 'lean_to') {
          // Rises towards the high side: distance from the low edge.
          const [dx, dz] = { n: [0, 1], s: [0, -1], e: [-1, 0], w: [1, 0] }[roof.high];
          d = run(lx, lz, dx, dz);
        } else if (roof.axis === 'x') d = Math.min(run(lx, lz, 0, -1), run(lx, lz, 0, 1));
        else d = Math.min(run(lx, lz, -1, 0), run(lx, lz, 1, 0));
        dist[lx + lz * f.w] = d;
      }
    }
  }

  let maxD = 0;
  for (let i = 0; i < n; i++) maxD = Math.max(maxD, dist[i]);
  const exact = new Float32Array(n);
  const base = v.yTop + 1;
  const R = Math.min(f.w, f.d) / 2;
  for (let lz = 0; lz < f.d; lz++) {
    for (let lx = 0; lx < f.w; lx++) {
      const i = lx + lz * f.w;
      if (!inD[i]) continue;
      const r = Math.hypot(lx + 0.5 - f.w / 2, lz + 0.5 - f.d / 2);
      const h = dist[i] - 1;
      switch (roof.type) {
        case 'flat': exact[i] = base; break;
        case 'cone': exact[i] = base - o * roof.pitch + Math.max(0, R - 0.5 - r) * roof.pitch; break;
        case 'dome': exact[i] = base + Math.sqrt(Math.max(0, (R - 0.5) ** 2 - r * r)) * roof.pitch; break;
        case 'gambrel': {
          const k = Math.max(1, Math.round((maxD - 1) * 0.5));
          exact[i] = base - o * 2 + (h <= k ? h * 2 : k * 2 + (h - k) * 0.75);
          break;
        }
        default: exact[i] = base - o * roof.pitch + h * roof.pitch;
      }
    }
  }
  return { ...f, inD, exact };
}

export function layoutVolumes(spec: BuildingSpec, style: StylePack, seed: number, weathering: number): Vol[] {
  const placed = new Map<string, Vol>();
  const vols: Vol[] = [];
  spec.volumes.forEach((vs, index) => {
    const [w, d] = vs.size;
    const [x0, z0] = place(vs, w, d, placed);
    const shape = vs.shape ?? 'rect';
    const floors = vs.floors ?? 1;
    const fh = vs.floorHeight ?? style.floorHeight;
    const y0 = 1 + (vs.elevation ?? 0);
    const base = {
      spec: vs,
      id: vs.id,
      index,
      x0,
      z0,
      w,
      d,
      shape,
      inside: footprint(vs, w, d),
      floors,
      fh,
      y0,
      yTop: y0 + floors * fh,
      framed: (shape === 'rect' || shape === 'L') && (vs.frame ?? style.frame),
      roof: resolveRoof(vs, style, w, d),
      mats: new Materials(mergePalette(style, spec.palette, vs.palette), seed + index, weathering),
    };
    const field = roofField(base);
    let top = base.yTop;
    field.exact.forEach((e, i) => field.inD[i] && (top = Math.max(top, Math.floor(e))));
    const vol: Vol = { ...base, field, priority: top * 100 - index };
    vols.push(vol);
    placed.set(vol.id, vol);
  });
  return vols;
}
