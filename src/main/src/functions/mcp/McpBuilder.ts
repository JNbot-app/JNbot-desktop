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
import { applyPatch, type PatchOp } from '../../../../common/builder/patch';
import { exportSchematic, type SchematicFormat } from '../../../../common/builder/schematic';
import { validateSpec, type BuildSpec } from '../../../../common/builder/spec';
import { keyLegend, renderLayer, renderView, viewKey, type ViewName } from '../../../../common/builder/views';

/**
 * The format reference as plain text like every other reference section, minus
 * the reply instructions meant for the in-app model. Examples are one spec per line.
 */
export function builderGuide(): string {
  const guide = BUILDER_SYSTEM.slice(0, BUILDER_SYSTEM.indexOf('\nReply:')).trim();
  const examples = Object.entries(EXAMPLE_SPECS).map(([name, spec]) => `${name}: ${JSON.stringify(spec)}`);
  return `${guide}\n\nExample BuildSpecs:\n${examples.join('\n')}`;
}

// Saved builds: one <name>.json spec per build in userData/builds, beside exported schematics.
const buildsDir = () => path.join(app.getPath('userData'), 'builds');
const fileName = (name?: string) => (name ?? 'build').replace(/[^\w-]+/g, '_').toLowerCase();

export function saveBuild(spec: BuildSpec) {
  fs.mkdirSync(buildsDir(), { recursive: true });
  fs.writeFileSync(path.join(buildsDir(), `${fileName(spec.name)}.json`), JSON.stringify(spec));
}

/** Saved builds, most recently changed first. */
export function listBuilds() {
  let files: string[];
  try {
    files = fs.readdirSync(buildsDir()).filter((file) => file.endsWith('.json'));
  } catch {
    return [];
  }
  return files
    .map((file) => {
      const full = path.join(buildsDir(), file);
      try {
        const spec = JSON.parse(fs.readFileSync(full, 'utf8')) as BuildSpec;
        return { name: spec.name ?? file.slice(0, -5), updatedAt: fs.statSync(full).mtimeMs, spec };
      } catch {
        return undefined;
      }
    })
    .filter((build) => build !== undefined)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export type BuildToolArgs = {
  mode?: 'create' | 'get' | 'patch' | 'materials' | 'list' | 'open';
  name?: string;
  spec?: BuildSpec;
  ops?: PatchOp[];
  open?: boolean;
  views?: ViewName[];
  layers?: number[];
  export?: SchematicFormat;
  profileKey?: string;
  account?: string;
  clientId?: string;
};

export type BuildHost = {
  getCurrent: () => BuildSpec | undefined;
  open: (spec: BuildSpec) => void;
  setCurrent: (spec: BuildSpec) => void;
  readInventory?: (args: { profileKey?: string; account?: string; clientId?: string }) => Promise<Map<string, number> | undefined>;
};

const stripNs = (name: string) => name.replace(/^minecraft:/, '');

async function renderResult(spec: BuildSpec, args: BuildToolArgs, host: BuildHost) {
  const errors = validateSpec(spec);
  if (errors.length) return { valid: false, errors };
  const { blueprint, warnings } = buildFromSpec(spec);
  host.setCurrent(spec);
  if (args.open !== false) host.open(spec);
  const chars = viewKey(blueprint);
  const views = Object.fromEntries((args.views ?? ['top', 'south']).map((view) => [view, renderView(blueprint, view, chars)]));
  for (const y of args.layers ?? []) views[`layer ${y}`] = renderLayer(blueprint, y, chars);
  let file: string | undefined;
  if (args.export) {
    fs.mkdirSync(buildsDir(), { recursive: true });
    file = path.join(buildsDir(), `${fileName(spec.name)}.${args.export}`);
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

export async function buildStructure(args: BuildToolArgs, host: BuildHost) {
  const mode = args.mode ?? (args.ops ? 'patch' : args.spec ? 'create' : args.name ? 'open' : 'get');

  if (mode === 'list') {
    return { builds: listBuilds().map(({ name, updatedAt }) => ({ name, updated: new Date(updatedAt).toISOString() })) };
  }

  if (mode === 'open') {
    const wanted = fileName(args.name);
    const build = listBuilds().find(({ name }) => fileName(name) === wanted);
    if (!build) return { valid: false, errors: [`No saved build named "${args.name ?? ''}". Use mode "list".`] };
    return renderResult(build.spec, args, host);
  }

  if (mode === 'get') {
    const current = host.getCurrent();
    if (!current) return { open: false, message: 'No build is currently open in the Builder.' };
    const { blueprint, warnings } = buildFromSpec(current);
    return {
      open: true,
      spec: current,
      size: { x: blueprint.size[0], y: blueprint.size[1], z: blueprint.size[2] },
      blocks: blueprint.blockCount,
      warnings,
    };
  }

  if (mode === 'patch') {
    const current = host.getCurrent();
    if (!current) return { valid: false, errors: ['No build is currently open to patch. Pass spec with mode "create" first.'] };
    if (!args.ops?.length) return { valid: false, errors: ['mode "patch" requires ops (JSON Patch operations).'] };
    let patched: BuildSpec;
    try {
      patched = applyPatch(current, args.ops);
    } catch (error) {
      return { valid: false, errors: [error instanceof Error ? error.message : String(error)] };
    }
    return renderResult(patched, args, host);
  }

  if (mode === 'materials') {
    const spec = args.spec ?? host.getCurrent();
    if (!spec) return { valid: false, errors: ['No build is open and no spec was provided.'] };
    const errors = validateSpec(spec);
    if (errors.length) return { valid: false, errors };
    const { blueprint } = buildFromSpec(spec);
    const materials = blueprint.materials();
    const inventory = host.readInventory
      ? await host.readInventory({ profileKey: args.profileKey, account: args.account, clientId: args.clientId })
      : undefined;
    if (!inventory) {
      return {
        name: spec.name,
        totalBlocks: blueprint.blockCount,
        materials: materials.map(([name, need]) => ({ name, need })),
      };
    }
    let totalMissing = 0;
    const rows = materials.map(([name, need]) => {
      const have = inventory.get(stripNs(name)) ?? 0;
      const missing = Math.max(0, need - have);
      totalMissing += missing;
      return { name, need, have, missing };
    });
    return {
      name: spec.name,
      totalBlocks: blueprint.blockCount,
      ready: totalMissing === 0,
      totalMissing,
      materials: rows,
    };
  }

  if (!args.spec) return { valid: false, errors: ['mode "create" requires spec.'] };
  return renderResult(args.spec, args, host);
}
