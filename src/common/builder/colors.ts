/**
 * Average look of solid building blocks, so a spec can ask for a color
 * ("#8b4513", or "#8b4513/wool" to stay in one family) and get the block
 * that looks closest, instead of guessing which block has that color.
 */

const DYE_ORDER = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const dyed = (suffix: string, colors: number[]) => Object.fromEntries(DYE_ORDER.map((dye, i) => [`${dye}_${suffix}`, colors[i]]));

/** Block id → average texture color (sides). */
export const BLOCK_COLORS: Record<string, number> = {
  ...dyed('wool', [0xe9ecec, 0xf07613, 0xbd44b3, 0x3aafd9, 0xf8c627, 0x70b919, 0xed8dac, 0x3e4447, 0x8e8e86, 0x158991, 0x792aac, 0x35399d, 0x724728, 0x546d1b, 0xa12722, 0x141519]),
  ...dyed('concrete', [0xcfd5d6, 0xe06101, 0xa9309f, 0x2389c7, 0xf1af15, 0x5ea918, 0xd5658e, 0x373a3e, 0x7d7d73, 0x157788, 0x64209c, 0x2c2e8f, 0x603c20, 0x495b24, 0x8e2121, 0x080a0f]),
  ...dyed('terracotta', [0xd1b2a1, 0xa25426, 0x96586c, 0x716c8a, 0xba8523, 0x677535, 0xa24e4f, 0x3a2a24, 0x876b62, 0x575b5b, 0x764656, 0x4a3b5b, 0x4d3324, 0x4c532a, 0x8f3d2e, 0x251710]),
  terracotta: 0x985e43,
  oak_planks: 0xa2834f, spruce_planks: 0x735531, birch_planks: 0xc0af79, jungle_planks: 0xa07351, acacia_planks: 0xa85a32,
  dark_oak_planks: 0x432b14, mangrove_planks: 0x763631, cherry_planks: 0xe3b3ad, bamboo_planks: 0xc2af52, crimson_planks: 0x653047, warped_planks: 0x2b6963,
  pale_oak_planks: 0xe3d9d6,
  oak_wood: 0x6d5534, spruce_wood: 0x3b2a19, birch_wood: 0xd8d7d2, jungle_wood: 0x564419, acacia_wood: 0x676157, dark_oak_wood: 0x3c2e1a,
  mangrove_wood: 0x544130, cherry_wood: 0x3a1f2c, crimson_hyphae: 0x5c1d1e, warped_hyphae: 0x3a3a4d, pale_oak_wood: 0x5e5753,
  stripped_oak_wood: 0xb1904f, stripped_spruce_wood: 0x74593a, stripped_birch_wood: 0xc5b077, stripped_jungle_wood: 0xab8555,
  stripped_acacia_wood: 0xae5c3b, stripped_dark_oak_wood: 0x604c31, stripped_mangrove_wood: 0x783630, stripped_cherry_wood: 0xd7918e,
  stone: 0x7e7e7e, cobblestone: 0x7a7a7a, mossy_cobblestone: 0x6e7a5e, stone_bricks: 0x7a7979, mossy_stone_bricks: 0x737d63,
  cracked_stone_bricks: 0x767676, smooth_stone: 0x9e9e9e, andesite: 0x888889, polished_andesite: 0x848786, diorite: 0xbcbcbc,
  polished_diorite: 0xc1c1c3, granite: 0x956755, polished_granite: 0x9a6a59, calcite: 0xdfe0dc, tuff: 0x6c6d66, tuff_bricks: 0x62675f,
  deepslate: 0x505053, cobbled_deepslate: 0x4d4d50, polished_deepslate: 0x484849, deepslate_bricks: 0x464649, deepslate_tiles: 0x36363a,
  blackstone: 0x2a2428, polished_blackstone: 0x353038, polished_blackstone_bricks: 0x302a32, basalt: 0x505157, smooth_basalt: 0x48484e,
  sandstone: 0xd8cb9b, smooth_sandstone: 0xe0d6aa, red_sandstone: 0xba6621, smooth_red_sandstone: 0xb5621f,
  bricks: 0x966152, mud_bricks: 0x89674f, packed_mud: 0x8e6b50, nether_bricks: 0x2c161a, red_nether_bricks: 0x45070b,
  quartz_block: 0xece6df, smooth_quartz: 0xece6df, purpur_block: 0xa97da9, end_stone: 0xdbde9e, end_stone_bricks: 0xdae0a2,
  prismarine: 0x63a597, prismarine_bricks: 0x63ab9e, dark_prismarine: 0x335b4c,
  copper_block: 0xc06b4f, exposed_copper: 0xa17e68, weathered_copper: 0x6c9c7a, oxidized_copper: 0x52a385,
  iron_block: 0xdcdcdc, gold_block: 0xf6d03d, diamond_block: 0x62ede4, emerald_block: 0x2acb57, lapis_block: 0x1f438c,
  redstone_block: 0xaa1a0a, coal_block: 0x101010, netherite_block: 0x423d3f, amethyst_block: 0x8662bf, obsidian: 0x0f0b19,
  dirt: 0x866043, coarse_dirt: 0x77553b, mud: 0x3b3539, clay: 0xa0a6b2, moss_block: 0x596e2d, snow_block: 0xf4fbfb,
  packed_ice: 0x8db4fa, blue_ice: 0x74a8fd, bone_block: 0xe5e1cf, honeycomb_block: 0xe5941e, hay_block: 0xa68b0c,
  nether_wart_block: 0x731b1b, warped_wart_block: 0x167a7a, netherrack: 0x6e3333, dried_kelp_block: 0x323b27,
  sea_lantern: 0xacc8be, glowstone: 0xab8654, shroomlight: 0xf09447,
};

/** Light sources only on request (by family), they change the mood. */
const LIGHTS = new Set(['sea_lantern', 'glowstone', 'shroomlight']);

const HEX = /^#([0-9a-f]{6})(?:\/([a-z_]+))?$/i;
export const isColorBlock = (block: string) => HEX.test(block);

/** OKLab: distances match how different colors look. */
function lab(rgb: number): [number, number, number] {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255].map((c) => lin(c / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363433257 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995747 * g + 0.1073969271 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const LABS = Object.entries(BLOCK_COLORS).map(([name, rgb]) => [name, lab(rgb)] as const);

const cache = new Map<string, string | undefined>();
/** The block that looks closest to "#rrggbb" (optionally "/family", e.g. wool, concrete, planks); undefined if no block fits. */
export function nearestBlock(color: string): string | undefined {
  if (cache.has(color)) return cache.get(color);
  const match = HEX.exec(color);
  let best: string | undefined;
  if (match) {
    const [L, A, B] = lab(parseInt(match[1], 16));
    const family = match[2]?.toLowerCase();
    let bestDist = Infinity;
    for (const [name, [l, a, b]] of LABS) {
      if (family ? !name.includes(family) : LIGHTS.has(name)) continue;
      // Blocks are duller and darker than screen colors: for vivid requests
      // the hue counts more and the brightness less, so pure red stays red.
      const C1 = Math.hypot(A, B), C2 = Math.hypot(a, b);
      const turn = Math.abs(Math.atan2(B, A) - Math.atan2(b, a));
      const dH = 2 * C1 * Math.sin(Math.min(turn, 2 * Math.PI - turn) / 2);
      const d = Math.max(0.3, 1 - 3 * C1) * (L - l) ** 2 + (C1 - C2) ** 2 + 1.5 * dH * dH;
      if (d < bestDist) [best, bestDist] = [name, d];
    }
  }
  cache.set(color, best);
  return best;
}
