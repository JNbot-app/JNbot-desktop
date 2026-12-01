/**
 * Text → BuildSpec with an LLM. The model only writes the compact spec (or a
 * JSON Patch for edits); the engine adds every block. One call per request,
 * plus at most two short repair calls, keeps free-tier quotas intact.
 */
import { addUsage, llmAnswerText, parseLlmJson, type LlmCallOptions, type LlmComplete, type LlmMessage, type LlmUsage } from '../llm';
import { buildFromSpec } from './engine';
import { EXAMPLE_SPECS, EXAMPLE_TAGS } from './examples';
import { applyPatch, type PatchOp } from './patch';
import { ROLES, ROOFS, ROOM_TYPES, SHAPES, TREE_KINDS, TREE_SHAPES, WINDOWS, normalizeSpec, validateSpec, type BuildSpec } from './spec';
import { STYLES } from './styles';

export type LlmBuildInput = { prompt: string; /** Edit this spec instead of starting over. */ spec?: BuildSpec; streamId?: string };
export type LlmBuildResult = { spec: BuildSpec; summary: string; usage?: LlmUsage };

const MAX_REPAIRS = 2;

/**
 * Static (so providers cache it) and terse: every token here is paid on
 * every request.
 */
export const BUILDER_SYSTEM = `You design Minecraft builds as a BuildSpec (JSON): anything the user asks for, such as a creature, statue, pixel art, vehicle, landscape, monument, sign or building. A deterministic engine turns it into blocks. Choose the parts that fit what was asked; only use "building" parts for actual houses and castles.

BuildSpec: {name, seed, materials: {"<alias>": Block}, parts: Part[]}
Coordinates: +x east, +y up, +z south. y=0 is the ground layer, so things standing on the ground start at y=1. Build around x=0, z=0. 1 block = 1 m: a person is 2 tall, a house 7-15 wide, a statue or creature 20-50 long.
Block: a 1.21 block id, optionally with state ("oak_stairs[facing=east,half=bottom]"), a color "#rrggbb" (the engine picks the solid block that looks closest; "#rrggbb/wool" stays in a family: wool, concrete, terracotta, planks, wood, stone, bricks...), a weighted mix [["stone",3],["andesite",1]] (clumped texture, colors allowed), or "$alias".

Parts (later parts overwrite earlier ones):
- box {from:[x,y,z], to:[x,y,z]}: inclusive corners.
- ellipsoid {center, radius: r | [rx,ry,rz], half?: top|bottom}: spheres, domes, eggs.
- cylinder {base:[x,y,z] bottom center, radius, height, radiusTop? (0 = cone/spike), axis?: y|x|z (x/z run east/south from base), sides?: 4|6|8 (4 + radiusTop 0 = pyramid)}.
- torus {center, radius, thickness, axis?}: rings, portals, wheels.
- tube {points: [[x,y,z],...], radius: r | [r per point]}: smooth curve through the points. Necks, tails, limbs, horns, branches, arches, cables. radius 0.5 is a 1-block line.
- blob {balls: [[x,y,z,r],...]}: balls melted into one smooth organic mass. Bodies, heads, rocks, clouds.
- sheet {points: [[x,y,z],...]}: flat filled polygon, 1 thick. Wing membranes, sails, fins, ramps.
- pixels {pos, rows: ["..kk..", ...] top row first, legend: {"k": Block}, facing?: s|n|e|w|up, depth?, scale?}: pixel art / images. "." is empty. pos is the bottom-left pixel as the viewer sees it; facing s = seen from the south (columns along +x, rows up); up = lying flat, top row north.
- voxels {pos (north-west-bottom corner), layers: [[rows north→south], ...] bottom layer first, legend}: small detailed 3D objects.
- text {pos, text, block, facing?, scale?, depth?}: 3x5 pixel letters.
- terrain {center, size: [x,z], height, roughness 0-1, shape?: circle|rect, top (default grass_block), block (default dirt/stone), depth? (underside, for floating islands)}: hills, islands, plinths.
- tree {pos (trunk base), kind: ${TREE_KINDS.join('|')} or a list to mix, then any of: shape: ${TREE_SHAPES.join('|')}, height, width (crown radius), trunk 1-3 (thickness), lean 0-1, branches 0-8, roots: bool, density 0-1, log, leaves, hanging (Block under the crown: weeping_vines, lantern[hanging=true])}. height/width can be [min, max]; with scatter or repeat every copy grows differently. Any block works as log/leaves (fantasy trees). For one-of-a-kind trees (huge, twisted, hollow), build them from tube + blob parts.
- block {pos, block}: one block. Combine with repeat/scatter for lanterns, flowers, posts.
- building {pos: [x,0,z], style, palette, volumes, facades, details, interior, rooms}: a complete furnished building, see below.
- group {pos, rotate?: 90|180|270, parts}: parts in local coordinates, moved and turned together.

Any part may add: id, block, top (block for upward-facing surfaces), gradient ([Block] bottom→top), pattern (how the part's block mixes are laid out: speckle (scattered single blocks) | patches (soft blobs; size = blob size) | layers (wavy strata; size = thickness) | stripes (in order; size = width × weight, axis x|y|z) | checker | veins (thin lines of the other blocks through the first); a name or {type, size, axis}; default small clumps), hollow (true or wall thickness), mode: add|carve (cut out: doors, windows, caves, tunnels)|fill (only empty cells)|paint (recolor existing blocks: stripes, bellies, moss), mirror: x|z|xz (adds a copy mirrored across x=0 / z=0: wings, legs, symmetric halves), repeat: {count, step: [dx,dy,dz], rotate?} (rows, stacks, or rotate 90 with count 4 for four corners around 0,0), scatter: {count, radius, around?: [x,z], gap?} (random copies standing on the ground), snap: ground (sets the part as one on the ground below it and levels the site: ponds, plazas, buildings, fountains, statues on terrain) | surface (each column follows the ground or floor below: paths, roads, carpets, rugs, flower beds).

Buildings (only for houses, halls, castles; one building holds several volumes):
volumes: [{id, shape: ${SHAPES.join('|')}, size: [x,z] 3-64, floors 1-12, floorHeight 3-8, at: "<earlier id>.<n|s|e|w|ne|nw|se|sw|center>", offset: [dx,dz], pos: [x,z], elevation, roof, palette, frame: bool (timber frame), cut: [x,z] + cutCorner (L shape)}]. "at" sides overlap the parent wall by 1; corners center on the parent's corner.
roof: {type: ${ROOFS.join('|')}, pitch (0.5 shallow, 1 = 45°, 2 steep), overhang 0-3, axis: x|z, high: n|s|e|w (lean_to), battlements: bool (flat)}.
facades: keys "default", a side ("s"), a volume id or "id.side": {window: ${WINDOWS.join('|')}, door: single|double|none, bays, shutters}.
palette roles: ${ROLES.join(', ')}; roof and trim are stair families (dark_oak, spruce, stone_brick, deepslate_tile...).
details: chimney, lanterns, path, bushes, garden, trees, trees:<n>, weathering:<0-3>, no:<detail>. interior: furnished (default)|basic|none. rooms: {"<volume id>": [${ROOM_TYPES.join('|')} per floor]}.
Styles: ${Object.values(STYLES).map((s) => `${s.id} (${s.frame ? 'timber frame' : 'plain walls'}, ${s.roof.type} roof)`).join(', ')}.

Design well:
- Capture the subject's silhouette first, then add detail. Make it big enough for detail.
- Terrain height varies, so don't guess y on it: add parts after the terrain and give them snap (y just needs to be roughly right). Inside buildings, put carpets on the floor with snap: surface.
- Creatures: blob torso and head, tubes for neck, tail and legs, mirror for paired limbs, sheets for wings; eyes, horns, claws, spikes.
- Nature: vary trees (height ranges, kinds, shapes) to fit the scene; a forest of identical trees looks fake.
- Colors: when the color matters more than the material (pixel art, creatures, flags, logos, color gradients), write the color as "#rrggbb" instead of guessing a block; many block names don't match their look (red_terracotta is brick brown, light_blue_terracotta is gray-purple). Use block ids for materials (stone_bricks, oak_planks), stairs, slabs, glass and lights.
- Pixel art: 16-48 wide, dark outline, 2-3 shades per color.
- Texture with 2-4 similar blocks and a pattern that fits the material: patches for snow/ice, moss or dirt on grass, layers for cliffs and mesas, veins for marble or lava cracks, stripes for candy canes, flags or awnings, checker for tiled floors, speckle only for fine grit. Keep rare blocks rare (weight 1 against 6+).
- Accents: trims, stairs/slabs, lights, plants. Use carve for openings and paint for markings.
- Only real Minecraft 1.21 block ids.

Reply: one short sentence saying what you designed, then one \`\`\`json block. Nothing else.
- New build: the whole BuildSpec.
- When given a current spec: a JSON Patch (RFC 6902) array against it, e.g. [{"op":"add","path":"/parts/-","value":{...}}]. For something completely different use [{"op":"replace","path":"","value":{...}}].`;

const words = (text: string) => new Set(text.toLowerCase().match(/[a-z]+/g) ?? []);

/** Built-in specs that best match the request (keyword overlap). */
export function pickExamples(prompt: string, count = 2): BuildSpec[] {
  const asked = words(prompt);
  return Object.entries(EXAMPLE_SPECS)
    .map(([id, spec]) => {
      const styles = spec.parts.map((p) => (p.type === 'building' ? p.style ?? '' : '')).join(' ');
      const tags = words(`${id} ${spec.name ?? ''} ${styles} ${EXAMPLE_TAGS[id] ?? ''}`);
      return { spec, score: [...asked].filter((w) => tags.has(w)).length };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map(({ spec }) => spec);
}

export function buildUserMessage({ prompt, spec }: LlmBuildInput): string {
  if (spec) return `Current spec:\n${JSON.stringify(spec)}\n\nChange: ${prompt}`;
  const examples = pickExamples(prompt).map((s) => JSON.stringify(s)).join('\n');
  return `Specs for reference (format and quality only, do not copy):\n${examples}\n\nDesign: ${prompt}`;
}

/** Problems with a reply, or the resulting spec. */
function readReply(text: string, current?: BuildSpec): { spec?: BuildSpec; problems: string[] } {
  let spec: BuildSpec;
  try {
    const json = parseLlmJson<BuildSpec | PatchOp[]>(text);
    spec = Array.isArray(json) ? applyPatch(current ?? ({} as BuildSpec), json) : json;
  } catch (error) {
    return { problems: [(error as Error).message] };
  }
  const problems = validateSpec(spec);
  if (problems.length) return { problems };
  try {
    buildFromSpec(spec);
  } catch (error) {
    return { problems: [(error as Error).message] };
  }
  return { spec, problems: [] };
}

export async function designBuild(complete: LlmComplete, input: LlmBuildInput, options: LlmCallOptions = {}): Promise<LlmBuildResult> {
  // Patches are written against the current format.
  if (input.spec) input = { ...input, spec: normalizeSpec(input.spec) };
  const status = (text: string) => options.onEvent?.({ type: 'status', text });
  const messages: LlmMessage[] = [{ role: 'user', content: buildUserMessage(input) }];
  let usage: LlmUsage | undefined;
  status(input.spec ? 'Planning the changes' : 'Designing');
  for (let attempt = 0; attempt <= MAX_REPAIRS; attempt++) {
    const response = await complete({ system: BUILDER_SYSTEM, messages, maxTokens: input.spec ? 4_000 : 8_000 }, options);
    usage = addUsage(usage, response.usage);
    const { spec, problems } = readReply(response.text, input.spec);
    if (spec) {
      spec.seed ??= input.spec?.seed ?? Math.floor(Math.random() * 1e6);
      return { spec, summary: llmAnswerText(response.text), usage };
    }
    if (attempt === MAX_REPAIRS) break;
    status(`Fixing ${problems.length === 1 ? 'a problem' : `${problems.length} problems`}`);
    options.onEvent?.({ type: 'turn' });
    messages.push(
      { role: 'assistant', content: response.text, raw: response.raw },
      { role: 'user', content: `That has problems:\n${problems.join('\n')}\nReply again in the same format${input.spec ? ' (a patch against the current spec)' : ''}.` },
    );
  }
  throw new Error('The AI could not design a valid build. Try describing it differently, or pick another model in Settings.');
}
