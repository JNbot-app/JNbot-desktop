/**
 * The architecture engine for building parts: volumes, walls, roofs,
 * interiors and garden. All builder craft lives here and in the style packs.
 */
import type { BuildingSpec } from '../spec';
import { styleFor } from '../styles';
import { Ctx } from './context';
import { applyDetails, parseDetails } from './details';
import { buildInterior } from './interior';
import { layoutVolumes } from './layout';
import { buildRoof } from './roof';
import { buildVolume } from './walls';

/** Blocks and paintings of one building; the ground floor stands on y=0. */
export function buildBuilding(spec: BuildingSpec, seed: number) {
  const style = styleFor(spec.style);
  const details = parseDetails(spec, style);
  const vols = layoutVolumes(spec, style, seed, details.weathering);
  const ctx = new Ctx(spec, style, vols, seed);

  // Lower priority first; higher-priority volumes overwrite where they meet.
  const order = [...vols].sort((a, b) => a.priority - b.priority);
  for (const v of order) {
    buildVolume(ctx, v);
    buildRoof(ctx, v);
  }
  const interior = spec.interior ?? 'furnished';
  if (interior !== 'none') for (const v of order) buildInterior(ctx, v, interior === 'furnished');
  applyDetails(ctx, details);
  return { grid: ctx.grid, entities: ctx.entities };
}
