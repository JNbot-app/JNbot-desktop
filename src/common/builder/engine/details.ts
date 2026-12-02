/** Rule-based finishing touches: chimney, lanterns, paths and bushes. */
import { family } from '../materials';
import type { BuildingSpec } from '../spec';
import type { StylePack } from '../styles';
import { DIRS, hash3, noise3, rng, state } from './core';
import type { Ctx } from './context';
import { has, inRoof, roofY, type Vol } from './layout';
import { growTree } from './nature';
import { footprintCells } from './walls';

export type Details = { on: Set<string>; args: Map<string, string>; weathering: number };

export function parseDetails(spec: BuildingSpec, style: StylePack): Details {
  const on = new Set<string>();
  const args = new Map<string, string>();
  let weathering = 1;
  for (const entry of [...style.details, ...(spec.details ?? [])]) {
    const [name, arg] = entry.split(':');
    if (name === 'no') on.delete(arg);
    else if (name === 'weathering') weathering = Math.max(0, Math.min(3, Number(arg) || 0));
    else {
      on.add(name);
      if (arg) args.set(name, arg);
    }
  }
  return { on, args, weathering };
}

const SLOPED = ['gable', 'hip', 'gambrel', 'pyramid'];

export function applyDetails(ctx: Ctx, details: Details) {
  if (details.on.has('path')) paths(ctx);
  if (details.on.has('bushes')) bushes(ctx);
  if (details.on.has('lanterns')) lanterns(ctx);
  // Trees before flowers, so flowers fill in around them.
  if (details.on.has('trees')) trees(ctx, Number(details.args.get('trees')) || undefined);
  if (details.on.has('garden')) garden(ctx);
  if (details.on.has('chimney')) {
    const id = details.args.get('chimney');
    const v = id ? ctx.vols.find((vol) => vol.id === id) : ctx.vols.find((vol) => SLOPED.includes(vol.roof.type));
    if (v && v.roof.type !== 'flat') chimney(ctx, v);
  }
}

const insideAny = (ctx: Ctx, x: number, z: number) => ctx.vols.some((v) => has(v, x, z));

function paths(ctx: Ctx) {
  for (const d of ctx.doors) {
    if (d.vol.y0 !== 1) continue;
    const [nx, nz] = DIRS[d.n];
    for (const [ox, oz] of d.outer) {
      for (let j = 0; j <= 5; j++) {
        const x = ox + nx * j, z = oz + nz * j;
        if (insideAny(ctx, x, z) || ctx.grid.get(x, d.y - 1, z)) continue;
        ctx.grid.set(x, d.y - 1, z, d.vol.mats.pick('path', x, 0, z));
      }
    }
  }
}

function bushes(ctx: Ctx) {
  for (const v of ctx.vols) {
    if (v.y0 !== 1) continue;
    for (const c of footprintCells(v)) {
      if (c.normals.length !== 1) continue;
      const [nx, nz] = DIRS[c.normals[0]];
      const x = c.x + nx, z = c.z + nz;
      if (hash3(x, 7, z, ctx.seed) > 0.35 || insideAny(ctx, x, z)) continue;
      if (ctx.grid.get(x, v.y0, z) || ctx.grid.get(x, v.y0 - 1, z)) continue;
      // Not right in front of a door.
      if (ctx.doors.some((d) => d.outer.some(([ox, oz]) => Math.abs(ox - x) + Math.abs(oz - z) <= 1))) continue;
      const leaves = v.mats.pick('plant', x, v.y0, z);
      ctx.grid.set(x, v.y0, z, state(leaves, { distance: '7', persistent: 'true', waterlogged: 'false' }));
    }
  }
}

function lanterns(ctx: Ctx) {
  const hang = (v: Vol, x: number, y: number, z: number) => {
    if (ctx.grid.get(x, y, z) || !ctx.grid.get(x, y + 1, z)) return;
    ctx.grid.set(x, y, z, state(v.mats.main('light'), { hanging: 'true', waterlogged: 'false' }));
  };
  for (const v of ctx.vols) {
    if (v.roof.type === 'flat' || v.roof.overhang < 1 || !(v.shape === 'rect' || v.shape === 'L')) continue;
    // Under the eave, diagonally outside each outer corner.
    for (const c of footprintCells(v)) {
      if (c.normals.length !== 2) continue;
      const [a, b] = c.normals.map((n) => DIRS[n]);
      const x = c.x + a[0] + b[0], z = c.z + a[1] + b[1];
      if (inRoof(v, x, z) && !insideAny(ctx, x, z)) hang(v, x, roofY(v, x, z)! - 1, z);
    }
  }
  // Beside framed doors, under the beam above the recess.
  for (const d of ctx.doors) {
    if (!d.vol.framed) continue;
    const [tx, tz] = DIRS[d.t];
    const [fx, fz] = d.outer[0];
    const [lx, lz] = d.outer[d.outer.length - 1];
    const y = d.y + d.vol.fh - 1;
    hang(d.vol, fx - tx, y, fz - tz);
    hang(d.vol, lx + tx, y, lz + tz);
  }
}

function chimney(ctx: Ctx, v: Vol) {
  const inset = v.framed ? 2 : 1;
  const alongX = v.roof.axis === 'x';
  const cross = alongX ? v.d : v.w;
  const off = Math.floor(cross / 2) + (cross % 2 ? 1 : 0);
  const [x, z] = alongX ? [v.x0 + inset, v.z0 + off] : [v.x0 + off, v.z0 + inset];
  if (!has(v, x, z)) return;
  const top = roofY(v, x, z)! + 2;
  for (let y = v.yTop + 1; y <= top; y++) ctx.grid.set(x, y, z, family(v.mats.pick('chimney', x, y, z)).full);
  ctx.grid.set(x, top + 1, z, state('campfire', { facing: 'north', lit: 'true', signal_fire: 'false', waterlogged: 'false' }));
}

/** Ground cells around the buildings: [x, z] within `margin` of the footprints' bounds. */
function surroundings(ctx: Ctx, margin: number) {
  const ground = ctx.vols.filter((v) => v.y0 === 1);
  if (!ground.length) return { cells: [] as [number, number][], y: 1 };
  const x0 = Math.min(...ground.map((v) => v.field.x0)) - margin;
  const z0 = Math.min(...ground.map((v) => v.field.z0)) - margin;
  const x1 = Math.max(...ground.map((v) => v.field.x0 + v.field.w)) + margin;
  const z1 = Math.max(...ground.map((v) => v.field.z0 + v.field.d)) + margin;
  const cells: [number, number][] = [];
  for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) cells.push([x, z]);
  return { cells, y: 1 };
}

/** No roof, wall, path or door step above or at this ground cell. */
const open = (ctx: Ctx, x: number, y: number, z: number) =>
  !ctx.vols.some((v) => inRoof(v, x, z)) && !ctx.grid.get(x, y, z) && !ctx.grid.get(x, y - 1, z) &&
  !ctx.doors.some((d) => d.outer.some(([ox, oz]) => Math.abs(ox - x) + Math.abs(oz - z) <= 1));

/** Flower patches (clumped by noise) and grass around the building. */
function garden(ctx: Ctx) {
  const { cells, y } = surroundings(ctx, 4);
  const mats = ctx.vols[0].mats;
  for (const [x, z] of cells) {
    if (!open(ctx, x, y, z)) continue;
    const patch = noise3(x / 3, 0, z / 3, ctx.seed + 17);
    const roll = hash3(x, 3, z, ctx.seed);
    if (patch > 0.62 && roll < 0.55) ctx.grid.set(x, y, z, mats.pick('flower', x, y, z));
    else if (roll < 0.12) ctx.grid.set(x, y, z, roll < 0.03 ? 'fern' : 'short_grass');
  }
}

/** A few trees around the building, clear of roofs, paths and each other. */
function trees(ctx: Ctx, count?: number) {
  const { cells, y } = surroundings(ctx, 7);
  if (!cells.length) return;
  const random = rng(ctx.seed * 13 + 5);
  const wanted = count ?? Math.min(5, 2 + Math.floor(cells.length / 400));
  const planted: [number, number][] = [];
  // Distance to the nearest roof/wall column, so crowns don't hit the eaves.
  const clearance = (x: number, z: number) => {
    let best = Infinity;
    for (const v of ctx.vols) {
      const f = v.field;
      const dx = Math.max(f.x0 - x, 0, x - (f.x0 + f.w - 1));
      const dz = Math.max(f.z0 - z, 0, z - (f.z0 + f.d - 1));
      best = Math.min(best, Math.max(dx, dz));
    }
    return best;
  };
  for (let tries = 0; tries < 200 && planted.length < wanted; tries++) {
    const [x, z] = cells[Math.floor(random() * cells.length)];
    const gap = clearance(x, z);
    if (gap < 4 || gap > 7 || !open(ctx, x, y, z)) continue;
    if (planted.some(([px, pz]) => Math.max(Math.abs(px - x), Math.abs(pz - z)) < 6)) continue;
    planted.push([x, z]);
    const put = (px: number, py: number, pz: number, block: string, keep?: boolean) => {
      if (!keep || !ctx.grid.get(px, py, pz)) ctx.grid.set(px, py, pz, block);
    };
    growTree(put, x, y, z, ctx.vols[0].mats.pick('tree', x, y, z), random);
  }
}
