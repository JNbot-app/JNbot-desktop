/**
 * MCP access to the AI Builder: an assistant writes a BuildSpec, gets back
 * stats and text views to check it, and the build opens in the app's Builder.
 */
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { buildFromSpec } from '../../../../common/builder/engine';
import { EXAMPLE_SPECS } from '../../../../common/builder/examples';
import { BUILDER_SYSTEM } from '../../../../common/builder/llm';
import { exportSchematic, type SchematicFormat } from '../../../../common/builder/schematic';
import { validateSpec, type BuildSpec } from '../../../../common/builder/spec';
import { keyLegend, renderLayer, renderView, viewKey, type ViewName } from '../../../../common/builder/views';

/** The format reference, minus the reply instructions meant for the in-app model. */
export function builderGuide() {
  return {
    guide: BUILDER_SYSTEM.slice(0, BUILDER_SYSTEM.indexOf('\nReply:')).trim(),
    examples: EXAMPLE_SPECS,
  };
}

export type BuildToolArgs = {
  spec: BuildSpec;
  open?: boolean;
  views?: ViewName[];
  layers?: number[];
  export?: SchematicFormat;
};

export async function buildStructure(args: BuildToolArgs, open: (spec: BuildSpec) => void) {
  const errors = validateSpec(args.spec);
  if (errors.length) return { valid: false, errors };
  const { blueprint, warnings } = buildFromSpec(args.spec);
  if (args.open !== false) open(args.spec);
  const chars = viewKey(blueprint);
  const views = Object.fromEntries((args.views ?? ['top', 'south']).map((view) => [view, renderView(blueprint, view, chars)]));
  for (const y of args.layers ?? []) views[`layer ${y}`] = renderLayer(blueprint, y, chars);
  let file: string | undefined;
  if (args.export) {
    const dir = path.join(app.getPath('userData'), 'builds');
    fs.mkdirSync(dir, { recursive: true });
    const name = (args.spec.name ?? 'build').replace(/[^\w-]+/g, '_').toLowerCase();
    file = path.join(dir, `${name}.${args.export}`);
    fs.writeFileSync(file, await exportSchematic(blueprint, args.export));
  }
  return {
    valid: true,
    warnings,
    size: { x: blueprint.size[0], y: blueprint.size[1], z: blueprint.size[2] },
    blocks: blueprint.blockCount,
    paintings: blueprint.entities.length,
    views,
    /** Letter → block in the views ("." is empty, "#" any other block). */
    key: keyLegend(chars),
    opened: args.open !== false,
    file,
  };
}
