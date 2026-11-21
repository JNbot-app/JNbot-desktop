/**
 * Approximate block shapes and colors for the preview. No Mojang textures are
 * bundled; every block is drawn as a few colored boxes.
 */
import { parseState, type BlockProps, type BlueprintEntity } from 'common/builder/blueprint';
import { BLOCK_COLORS } from 'common/builder/colors';

/** [x0, y0, z0, x1, y1, z1] in block units (0..1). */
export type Box = [number, number, number, number, number, number];

const px = (n: number) => n / 16;
const FULL: Box = [0, 0, 0, 1, 1, 1];

type Dir = 'north' | 'south' | 'east' | 'west';
const CCW: Record<Dir, Dir> = { north: 'west', west: 'south', south: 'east', east: 'north' };
const OPP: Record<Dir, Dir> = { north: 'south', south: 'north', east: 'west', west: 'east' };

/** A thin panel against one side of the block. */
function panel(side: Dir, t: number, y0 = 0, y1 = 1): Box {
  switch (side) {
    case 'north': return [0, y0, 0, 1, y1, t];
    case 'south': return [0, y0, 1 - t, 1, y1, 1];
    case 'west': return [0, y0, 0, t, y1, 1];
    case 'east': return [1 - t, y0, 0, 1, y1, 1];
  }
}

/** The quarter (half-height) of a block on two sides, used by stairs. */
function quarter(a: Dir, b: Dir, y0: number): Box {
  const xs = a === 'east' || b === 'east' ? [0.5, 1] : [0, 0.5];
  const zs = a === 'south' || b === 'south' ? [0.5, 1] : [0, 0.5];
  return [xs[0], y0, zs[0], xs[1], y0 + 0.5, zs[1]];
}

function stairs(p: BlockProps): Box[] {
  const f = (p.facing ?? 'north') as Dir;
  const top = p.half === 'top';
  const base: Box = top ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1];
  const y = top ? 0 : 0.5;
  const left = CCW[f], right = OPP[left];
  const back = [quarter(f, left, y), quarter(f, right, y)];
  switch (p.shape) {
    case 'outer_left': return [base, quarter(f, left, y)];
    case 'outer_right': return [base, quarter(f, right, y)];
    case 'inner_left': return [base, ...back, quarter(OPP[f], left, y)];
    case 'inner_right': return [base, ...back, quarter(OPP[f], right, y)];
    default: return [base, ...back];
  }
}

/** Center post plus arms to the connected sides (panes, bars, fences, walls). */
function connected(p: BlockProps, post: number, arm: number, y0: number, y1: number, armTop = y1): Box[] {
  const a = (1 - post) / 2, b = 1 - a;
  const c = (1 - arm) / 2, d = 1 - c;
  const boxes: Box[] = [[a, y0, a, b, y1, b]];
  const on = (side: Dir) => p[side] === 'true' || p[side] === 'low' || p[side] === 'tall';
  if (on('north')) boxes.push([c, y0, 0, d, armTop, a]);
  if (on('south')) boxes.push([c, y0, b, d, armTop, 1]);
  if (on('west')) boxes.push([0, y0, c, a, armTop, d]);
  if (on('east')) boxes.push([b, y0, c, 1, armTop, d]);
  return boxes;
}

const PLANTS = /^(short_grass|fern|poppy|dandelion|cornflower|oxeye_daisy|allium|azure_bluet|lily_of_the_valley|\w+_tulip|blue_orchid|\w+_sapling)$/;

export function blockBoxes(state: string): Box[] {
  const { name, props: p } = parseState(state);
  if (name.endsWith('_stairs')) return stairs(p);
  if (name.endsWith('_slab')) return p.type === 'top' ? [[0, 0.5, 0, 1, 1, 1]] : p.type === 'double' ? [FULL] : [[0, 0, 0, 1, 0.5, 1]];
  if (name.endsWith('_trapdoor')) {
    if (p.open === 'true') return [panel(OPP[(p.facing ?? 'north') as Dir], px(3))];
    return [p.half === 'top' ? [0, px(13), 0, 1, 1, 1] : [0, 0, 0, 1, px(3), 1]];
  }
  if (name.endsWith('_door')) return [panel(OPP[(p.facing ?? 'north') as Dir], px(3))];
  if (name === 'ladder') return [panel(OPP[(p.facing ?? 'north') as Dir], px(1))];
  if (name.endsWith('pane') || name === 'iron_bars') return connected(p, px(2), px(2), 0, 1);
  if (name.endsWith('_fence')) return connected(p, px(4), px(2), 0, 1, px(15));
  if (name.endsWith('_wall')) return connected(p, p.up === 'false' ? px(6) : px(8), px(6), 0, p.up === 'false' ? px(14) : 1, px(14));
  if (name.endsWith('lantern')) {
    const y = p.hanging === 'true' ? px(1) : 0;
    return [[px(5), y, px(5), px(11), y + px(7), px(11)]];
  }
  if (name.endsWith('campfire')) return [[0, 0, 0, 1, px(7), 1]];
  if (name.endsWith('torch')) return [[px(7), 0, px(7), px(9), px(10), px(9)]];
  if (name.endsWith('carpet')) return [[0, 0, 0, 1, px(1), 1]];
  if (name === 'dirt_path' || name === 'farmland') return [[0, 0, 0, 1, px(15), 1]];
  if (name.endsWith('button')) return [[px(5), 0, px(6), px(11), px(2), px(10)]];
  if (name === 'flower_pot' || name.startsWith('potted_')) return [[px(5), 0, px(5), px(11), px(6), px(11)]];
  if (name.endsWith('_bed')) return [[0, 0, 0, 1, px(9), 1]];
  if (name === 'chest' || name === 'trapped_chest') return [[px(1), 0, px(1), px(15), px(14), px(15)]];
  if (name.endsWith('pressure_plate')) return [[px(1), 0, px(1), px(15), px(1), px(15)]];
  if (PLANTS.test(name)) return [[px(4), 0, px(4), px(12), px(12), px(12)]];
  return [FULL];
}

/** Entities drawn as boxes too; paintings are a thin panel on the wall behind them. */
export function entityBoxes(e: BlueprintEntity): Box[] {
  if (e.id === 'painting') return [panel(OPP[e.facing ?? 'south'], px(1), px(1), px(15))];
  return [[px(4), 0, px(4), px(12), px(8), px(12)]];
}

// --- Colors --------------------------------------------------------------------

/** Dye colors (wool) for carpets, beds, banners and glass. */
const DYES = Object.fromEntries(Object.entries(BLOCK_COLORS).filter(([n]) => n.endsWith('_wool')).map(([n, c]) => [n.slice(0, -5), c]));

const WOOD: Record<string, [planks: number, bark: number]> = {
  dark_oak: [0x4a301a, 0x3c2e1a], oak: [0xb8945f, 0x6d5534], spruce: [0x735531, 0x3b2a19],
  birch: [0xc8b77a, 0xd8d7d2], jungle: [0xb88764, 0x564419], acacia: [0xa85a32, 0x676157],
  mangrove: [0x763631, 0x544130], cherry: [0xe3b3ad, 0x3a1f2c], bamboo: [0xc2af52, 0x7f8f2e],
  crimson: [0x6a344b, 0x5c1d1e], warped: [0x2b6963, 0x3a3a4d],
};

/** Ordered: the first matching pattern wins. */
const COLORS: [RegExp, number][] = [
  [/glass/, 0x8ccbe6],
  [/^potted_|^flower_pot/, 0x8a4a2a],
  [/^poppy|_tulip$/, 0xc0302a],
  [/^dandelion/, 0xf0d030],
  [/^cornflower|^blue_orchid/, 0x4a6ad8],
  [/^allium/, 0xa060d0],
  [/^oxeye_daisy|^azure_bluet|^lily_of_the_valley/, 0xe8e8e0],
  [/^short_grass|^fern/, 0x5a9a3a],
  [/^chest|^barrel/, 0x9c6b30],
  [/^furnace|^smoker/, 0x6e6e6e],
  [/^crafting_table/, 0x9a6b3c],
  [/^bookshelf|^lectern/, 0x7b5a34],
  [/^cauldron/, 0x3c3c3c],
  [/^mossy_cobblestone/, 0x6e7a5e],
  [/^mossy_stone_brick/, 0x737d63],
  [/^cracked_stone_brick/, 0x767676],
  [/^(stone_brick|chiseled_stone)/, 0x7a7a7a],
  [/^cobblestone/, 0x7a7a7a],
  [/^cobbled_deepslate/, 0x4d4d50],
  [/^deepslate_tile/, 0x36363a],
  [/^deepslate_brick/, 0x464649],
  [/deepslate/, 0x505053],
  [/^polished_andesite|^andesite/, 0x888889],
  [/^polished_diorite|^diorite/, 0xbcbcbc],
  [/^polished_granite|^granite/, 0x956755],
  [/^calcite/, 0xdfe0dc],
  [/^mushroom_stem/, 0xcbc4b9],
  [/^smooth_stone|^stone/, 0x7e7e7e],
  [/^red_nether_brick/, 0x45070b],
  [/nether_brick/, 0x2c161a],
  [/^mud_brick/, 0x89674f],
  [/brick/, 0x966152],
  [/sandstone/, 0xd8cb9b],
  [/quartz/, 0xece6df],
  [/blackstone/, 0x2a2428],
  [/^tuff/, 0x6c6d66],
  [/^dirt_path/, 0x947a41],
  [/^coarse_dirt/, 0x77553b],
  [/^gravel/, 0x837f7e],
  [/^dirt|^rooted_dirt|^mud$/, 0x866043],
  [/^grass_block|^moss/, 0x5f9f3a],
  [/^flowering_azalea/, 0x7d8a3e],
  [/^azalea_leaves/, 0x5a7a2a],
  [/^spruce_leaves/, 0x3a5e3a],
  [/^cherry_leaves/, 0xe6a8c0],
  [/leaves/, 0x4d7a2a],
  [/lantern/, 0xe8a04a],
  [/campfire/, 0xd8752a],
  [/^ladder/, 0x7a5a32],
  [/^white_terracotta/, 0xd1b2a1],
  [/^terracotta/, 0x985e43],
  [/^hay_block/, 0xb5a12a],
  [/^iron/, 0xc8c8c8],
  [/^gold/, 0xf6d03d],
  [/^diamond/, 0x62ede4],
  [/^emerald/, 0x2acb57],
  [/^lapis/, 0x2a52a8],
  [/^redstone/, 0xaa1a0a],
  [/^coal_block/, 0x161616],
  [/^netherite/, 0x423d3f],
  [/obsidian/, 0x1a1028],
  [/^netherrack/, 0x6e3333],
  [/^magma/, 0x8f3f1a],
  [/^glowstone|^shroomlight|^ochre_froglight/, 0xf0b45a],
  [/^sea_lantern|^pearlescent_froglight/, 0xd8e6e0],
  [/^verdant_froglight/, 0xd8eccc],
  [/^dark_prismarine/, 0x335b4c],
  [/prismarine/, 0x63a597],
  [/^red_sand/, 0xbe6621],
  [/^sand|^suspicious_sand/, 0xdbcfa3],
  [/^snow|^powder_snow/, 0xf4fbfb],
  [/^blue_ice/, 0x74a8fd],
  [/ice$/, 0x8db4fa],
  [/^water/, 0x3f76e4],
  [/^lava/, 0xd85a12],
  [/purpur/, 0xa97da9],
  [/^end_stone/, 0xdbde9e],
  [/oxidized_copper|oxidized_cut_copper/, 0x52a385],
  [/weathered_(cut_)?copper/, 0x6c9c7a],
  [/exposed_(cut_)?copper/, 0xa07d67],
  [/copper|lightning_rod/, 0xc06b4f],
  [/amethyst/, 0x8662bf],
  [/^bone_block/, 0xe5e1cf],
  [/^nether_wart_block/, 0x731b1b],
  [/^warped_wart_block/, 0x167a7a],
  [/^honey/, 0xe9a02b],
  [/^slime/, 0x70c05a],
  [/^clay/, 0xa0a6b2],
  [/^mud$|^packed_mud/, 0x3b3539],
  [/^dripstone|pointed_dripstone/, 0x866b5c],
  [/^sculk/, 0x0c2a33],
  [/^bamboo/, 0xc2af52],
  [/^melon/, 0x72921e],
  [/pumpkin/, 0xc6761d],
];

export const isTransparent = (name: string) => /glass|^water$|^ice$/.test(name);
export const isEmissive = (name: string) => /lantern|campfire|torch|glowstone|shroomlight|froglight|lava|magma/.test(name);

export function blockColor(state: string): number {
  const { name } = parseState(state);
  if (BLOCK_COLORS[name] !== undefined) return BLOCK_COLORS[name];
  for (const [re, color] of COLORS) if (re.test(name)) return color;
  for (const [dye, color] of Object.entries(DYES).sort((a, b) => b[0].length - a[0].length)) {
    if (name.startsWith(`${dye}_`)) return color;
  }
  const wood = Object.keys(WOOD).find((w) => name.includes(w));
  if (wood) {
    const [planks, bark] = WOOD[wood];
    return /_(log|wood|stem|hyphae)$/.test(name) && !name.startsWith('stripped_') ? bark : planks;
  }
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) | 0;
  const g = 0x70 + (Math.abs(h) % 0x30);
  return (g << 16) | (g << 8) | g;
}
