/**
 * The build engine: BuildSpec → Blueprint. Deterministic for a given spec and
 * seed. Parts are composed in scene.ts; buildings come from building.ts.
 */
import { Blueprint, type BlueprintEntity, type Vec3 } from '../blueprint';
import { normalizeSpec, validateSpec, type BuildSpec } from '../spec';
import { solveStates } from './blockstates';
import { key, unkey, type Grid } from './core';
import { settleDecorations } from './ground';
import { renderScene } from './scene';

export type BuildResult = { blueprint: Blueprint; warnings: string[] };

/** Largest build the preview and exports handle comfortably. */
const MAX_SIDE = 384;

export function buildFromSpec(input: BuildSpec): BuildResult {
  const spec = normalizeSpec(input);
  const errors = validateSpec(spec);
  if (errors.length) throw new Error(errors.join('\n'));

  const scene = renderScene(spec, spec.seed ?? 1);
  if (!scene.grid.cells.size) throw new Error('The build has no blocks');
  settleDecorations(scene.grid);
  solveStates(scene.grid);

  const warnings: string[] = [];
  const floating = countFloating(scene.grid);
  if (floating) warnings.push(`${floating} blocks float (not connected to the ground)`);
  return { blueprint: toBlueprint(scene, input), warnings };
}

/**
 * Blocks not connected to the bottom two layers. Edges and corners count as
 * connected, like stair steps on a roof.
 */
export function countFloating(grid: Grid): number {
  let minY = Infinity;
  for (const k of grid.cells.keys()) minY = Math.min(minY, unkey(k)[1]);
  const seen = new Set<number>();
  const queue: number[] = [];
  for (const k of grid.cells.keys()) {
    if (unkey(k)[1] <= minY + 1) {
      seen.add(k);
      queue.push(k);
    }
  }
  const neighbors: [number, number, number][] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) if (dx || dy || dz) neighbors.push([dx, dy, dz]);
  }
  while (queue.length) {
    const [x, y, z] = unkey(queue.pop()!);
    for (const [dx, dy, dz] of neighbors) {
      const s = grid.get(x + dx, y + dy, z + dz);
      if (!s) continue;
      const k = key(x + dx, y + dy, z + dz);
      if (!seen.has(k)) {
        seen.add(k);
        queue.push(k);
      }
    }
  }
  return grid.cells.size - seen.size;
}

function toBlueprint({ grid, entities }: { grid: Grid; entities: BlueprintEntity[] }, spec: BuildSpec): Blueprint {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const k of grid.cells.keys()) {
    unkey(k).forEach((c, i) => {
      lo[i] = Math.min(lo[i], c);
      hi[i] = Math.max(hi[i], c);
    });
  }
  const size = hi.map((h, i) => h - lo[i] + 1) as Vec3;
  if (size.some((n) => n > MAX_SIDE)) throw new Error(`The build is ${size.join('×')}; keep it within ${MAX_SIDE} blocks per side`);
  const bp = new Blueprint(size, undefined, undefined, { name: spec.name, spec, seed: spec.seed });
  for (const [k, s] of grid.cells) {
    const [x, y, z] = unkey(k);
    bp.set(x - lo[0], y - lo[1], z - lo[2], s);
  }
  bp.entities = entities.map((e) => ({ ...e, pos: e.pos.map((c, i) => c - lo[i]) as Vec3 }));
  return bp;
}
