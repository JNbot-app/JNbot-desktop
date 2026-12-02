/**
 * Interiors: a ladder between floors, a light per floor and, when furnished,
 * one room per floor with furniture along the walls, a table or rug in the
 * middle, plants and paintings.
 */
import { parseState } from '../blueprint';
import { family, isFullCube } from '../materials';
import type { RoomType } from '../spec';
import { DIRS, DIR_LIST, hash3, opposite, rng, state, type Dir } from './core';
import type { Ctx } from './context';
import { has, type Vol } from './layout';

/** Cells at least `depth` blocks from the outside (away from walls and recessed panels). */
function deepCells(v: Vol, depth: number) {
  const out: [number, number][] = [];
  for (let lz = 0; lz < v.d; lz++) {
    for (let lx = 0; lx < v.w; lx++) {
      const x = v.x0 + lx, z = v.z0 + lz;
      let ok = has(v, x, z);
      for (let dz = -depth + 1; dz < depth && ok; dz++) {
        for (let dx = -depth + 1; dx < depth && ok; dx++) ok = has(v, x + dx, z + dz);
      }
      if (ok) out.push([x, z]);
    }
  }
  return out;
}

const PAINTINGS = ['kebab', 'aztec', 'alban', 'aztec2', 'bomb', 'plant', 'wasteland'];
const POTTED = ['potted_fern', 'potted_poppy', 'potted_azalea_bush', 'potted_red_tulip', 'potted_blue_orchid', 'potted_dandelion'];

/** Furniture along the walls per room, in order of importance. */
const WALL_ITEMS: Record<RoomType, string[]> = {
  living: ['bookshelf', 'chest', 'barrel', 'bookshelf', 'barrel'],
  kitchen: ['furnace', 'crafting_table', 'smoker', 'barrel', 'chest', 'cauldron', 'barrel'],
  bedroom: ['bed', 'chest', 'bed', 'bookshelf', 'barrel'],
  library: ['bookshelf', 'bookshelf', 'lectern', 'bookshelf', 'bookshelf', 'bookshelf', 'chest'],
  storage: ['chest', 'barrel', 'chest', 'barrel', 'chest', 'barrel', 'crafting_table'],
  hall: ['barrel', 'chest'],
};

/** Default room per floor: one-room houses get everything, taller ones a room per floor. */
function defaultRoom(floors: number, k: number): RoomType[] {
  if (floors === 1) return ['living', 'bedroom'];
  if (k === 0) return ['kitchen', 'living'];
  if (k === floors - 1 && floors >= 3) return ['library'];
  return ['bedroom'];
}

export function buildInterior(ctx: Ctx, v: Vol, furnished: boolean) {
  const deep = deepCells(v, v.framed ? 3 : 2);
  if (!deep.length) return;
  const isDeep = new Set(deep.map(([x, z]) => `${x},${z}`));
  const solid = (x: number, y: number, z: number) => {
    const s = ctx.grid.get(x, y, z);
    return !!s && isFullCube(parseState(s).name);
  };
  // Keep the space just inside each door (ground floor) and around the ladder free.
  const doorway = new Set<string>();
  const reserved = new Set<string>();
  for (const d of ctx.doors) {
    if (d.vol !== v) continue;
    const [nx, nz] = DIRS[d.n];
    for (const [ox, oz] of d.outer) {
      for (let j = 1; j <= 4; j++) {
        for (const s of [-1, 0, 1]) {
          const [tx, tz] = DIRS[d.t];
          doorway.add(`${ox - nx * j + tx * s},${oz - nz * j + tz * s}`);
        }
      }
    }
  }

  let ladder: [number, number] | undefined;
  if (v.floors > 1) {
    const yEnd = v.y0 + (v.floors - 1) * v.fh;
    for (const [x, z] of deep) {
      if (doorway.has(`${x},${z}`)) continue;
      const support = DIR_LIST.find((d) => {
        const [dx, dz] = DIRS[d];
        if (isDeep.has(`${x + dx},${z + dz}`)) return false;
        for (let y = v.y0 + 1; y <= yEnd; y++) if (!solid(x + dx, y, z + dz)) return false;
        return true;
      });
      if (!support) continue;
      for (let y = v.y0 + 1; y <= yEnd; y++) {
        ctx.put(v, x, y, z, state('ladder', { facing: opposite(support), waterlogged: 'false' }));
      }
      ladder = [x, z];
      for (const [dx, dz] of [[0, 0], ...Object.values(DIRS)]) reserved.add(`${x + dx},${z + dz}`);
      break;
    }
  }

  // Hanging light near the middle of every floor.
  const cx = v.x0 + v.w / 2, cz = v.z0 + v.d / 2;
  const byCenter = [...deep].sort((a, b) => Math.hypot(a[0] + 0.5 - cx, a[1] + 0.5 - cz) - Math.hypot(b[0] + 0.5 - cx, b[1] + 0.5 - cz));
  const light = byCenter.find(([x, z]) => !ladder || x !== ladder[0] || z !== ladder[1]);
  for (let k = 0; k < v.floors && light; k++) {
    ctx.put(v, light[0], v.y0 + (k + 1) * v.fh - 1, light[1], state(v.mats.main('light'), { hanging: 'true', waterlogged: 'false' }));
  }

  if (!furnished) return;
  for (let k = 0; k < v.floors; k++) {
    const rooms = ctx.spec.rooms?.[v.id]?.[k] ? [ctx.spec.rooms[v.id][k]] : defaultRoom(v.floors, k);
    const blocked = new Set([...reserved, ...(k === 0 ? doorway : [])]);
    furnish(ctx, v, deep, isDeep, blocked, v.y0 + k * v.fh + 1, rooms, byCenter);
  }
}

function furnish(
  ctx: Ctx, v: Vol, deep: [number, number][], isDeep: Set<string>, reserved: Set<string>,
  y: number, rooms: RoomType[], byCenter: [number, number][],
) {
  const m = v.mats;
  const random = rng(ctx.seed * 31 + v.index * 7 + y);
  const trim = family(m.main('trim'));
  const free = (x: number, z: number, yy = y) => isDeep.has(`${x},${z}`) && !reserved.has(`${x},${z}`) && !ctx.grid.get(x, yy, z);
  const place = (x: number, z: number, s: string, yy = y) => {
    ctx.put(v, x, yy, z, s);
    reserved.add(`${x},${z}`);
  };
  const fullWall = (x: number, yy: number, z: number) => {
    const s = ctx.grid.get(x, yy, z);
    return !!s && isFullCube(parseState(s).name);
  };

  // Wall slots: a room cell against a solid wall (not a window), facing into the room.
  const slots: { x: number; z: number; wall: Dir }[] = [];
  for (const [x, z] of deep) {
    for (const d of DIR_LIST) {
      const [dx, dz] = DIRS[d];
      if (isDeep.has(`${x + dx},${z + dz}`)) continue;
      if (fullWall(x + dx, y, z + dz) && fullWall(x + dx, y + 1, z + dz)) slots.push({ x, z, wall: d });
    }
  }
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }

  // Table first so wall furniture never blocks it.
  const middle = byCenter.find(([x, z]) => free(x, z) && DIR_LIST.every((d) => free(x + DIRS[d][0], z + DIRS[d][1])));
  if (middle && (rooms.includes('living') || rooms.includes('kitchen') || rooms.includes('hall'))) {
    const [x, z] = middle;
    place(x, z, trim.fence ?? 'oak_fence');
    if (trim.fence) ctx.put(v, x, y + 1, z, `${trim.full.replace(/_planks$/, '')}_pressure_plate[powered=false]`);
    const sides: Dir[] = random() < 0.5 ? ['east', 'west'] : ['north', 'south'];
    for (const d of sides) place(x + DIRS[d][0], z + DIRS[d][1], state(trim.stairs, { facing: d, half: 'bottom', shape: 'straight' }));
  }
  // Furniture on every other wall slot, so the room stays walkable.
  const items = rooms.flatMap((room) => WALL_ITEMS[room]);
  let placed = 0;
  for (const slot of slots) {
    if (!items.length || placed >= Math.ceil(slots.length / 2)) break;
    const { x, z, wall } = slot;
    const inward = opposite(wall);
    const [ix, iz] = DIRS[inward];
    if (!free(x, z)) continue;
    const item = items[0];
    if (item === 'bed') {
      if (!free(x + ix, z + iz)) continue;
      const bed = m.pick('bed', x, y, z);
      place(x, z, state(bed, { facing: wall, part: 'head', occupied: 'false' }));
      place(x + ix, z + iz, state(bed, { facing: wall, part: 'foot', occupied: 'false' }));
    } else if (item === 'chest') place(x, z, state('chest', { facing: inward, type: 'single', waterlogged: 'false' }));
    else if (item === 'barrel') place(x, z, state('barrel', { facing: 'up', open: 'false' }));
    else if (item === 'furnace' || item === 'smoker') place(x, z, state(item, { facing: inward, lit: 'false' }));
    else if (item === 'lectern') place(x, z, state('lectern', { facing: inward, has_book: 'false', powered: 'false' }));
    else if (item === 'cauldron' || item === 'crafting_table' || item === 'bookshelf') place(x, z, item);
    else continue;
    items.shift();
    placed++;
    // Plants on top of storage now and then.
    if ((item === 'barrel' || item === 'chest') && hash3(x, y, z, ctx.seed) < 0.4) {
      ctx.put(v, x, y + 1, z, POTTED[Math.floor(hash3(z, y, x, ctx.seed) * POTTED.length)]);
    }
  }

  if ((rooms.includes('bedroom') || rooms.includes('library'))) {
    // A rug over the open middle of the room (cells not against a wall).
    for (const [x, z] of deep) {
      const open = DIR_LIST.every((d) => isDeep.has(`${x + DIRS[d][0]},${z + DIRS[d][1]}`));
      if (open && free(x, z)) ctx.put(v, x, y, z, m.pick('carpet', x, y, z));
    }
  }

  // Paintings on bare wall at eye level.
  let paintings = 0;
  for (const { x, z, wall } of slots) {
    if (paintings >= 2) break;
    const [dx, dz] = DIRS[wall];
    if (ctx.grid.get(x, y + 1, z) || !fullWall(x + dx, y + 1, z + dz)) continue;
    if (ctx.entities.some((e) => e.pos[0] === x && e.pos[1] === y + 1 && e.pos[2] === z)) continue;
    const variant = PAINTINGS[Math.floor(random() * PAINTINGS.length)];
    ctx.entities.push({ id: 'painting', pos: [x, y + 1, z], facing: opposite(wall), variant });
    paintings++;
  }
}
