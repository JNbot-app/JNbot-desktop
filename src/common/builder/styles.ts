/**
 * Style packs hold the builder knowledge as data: palettes (weighted, so walls
 * and roofs get texture), proportions and default details. Specs pick one and
 * only override what they need.
 */
import type { PaletteSpec, RoofSpec, Role, WindowType, Weighted } from './spec';

export type StylePack = {
  id: string;
  name: string;
  floorHeight: number;
  bayWidth: number;
  /** Timber frame with panels set one block back. */
  frame: boolean;
  roof: Required<Pick<RoofSpec, 'type' | 'pitch' | 'overhang'>>;
  window: WindowType;
  shutters: boolean;
  details: string[];
  palette: Record<Role, Weighted>;
};

export const STYLES: Record<string, StylePack> = {
  medieval: {
    id: 'medieval',
    name: 'Medieval',
    floorHeight: 4,
    bayWidth: 3,
    frame: true,
    roof: { type: 'gable', pitch: 1, overhang: 1 },
    window: 'single',
    shutters: true,
    details: ['chimney', 'lanterns', 'path', 'bushes', 'garden', 'trees'],
    palette: {
      foundation: [['cobblestone', 4], ['mossy_cobblestone', 2], ['andesite', 1]],
      wall: [['calcite', 5], ['mushroom_stem', 2], ['diorite', 1]],
      frame: 'spruce_log',
      roof: [['dark_oak', 3], ['spruce', 1]],
      floor: 'spruce_planks',
      window: 'glass_pane',
      door: 'spruce_door',
      trim: 'spruce',
      light: 'lantern',
      chimney: [['cobblestone', 3], ['stone_bricks', 1]],
      path: [['dirt_path', 4], ['coarse_dirt', 1], ['gravel', 1]],
      plant: [['azalea_leaves', 2], ['flowering_azalea_leaves', 1], ['oak_leaves', 1]],
      carpet: 'red_carpet',
      bed: 'red_bed',
      flower: [['poppy', 2], ['dandelion', 2], ['cornflower', 1], ['oxeye_daisy', 1], ['allium', 1]],
      tree: [['oak', 3], ['birch', 1]],
    },
  },
  nordic: {
    id: 'nordic',
    name: 'Nordic',
    floorHeight: 5,
    bayWidth: 3,
    frame: true,
    roof: { type: 'gable', pitch: 1.5, overhang: 1 },
    window: 'tall',
    shutters: false,
    details: ['chimney', 'lanterns', 'path', 'bushes', 'garden', 'trees'],
    palette: {
      foundation: [['stone_bricks', 3], ['cobblestone', 2], ['mossy_stone_bricks', 1]],
      wall: [['spruce_planks', 5], ['stripped_spruce_wood', 1]],
      frame: 'dark_oak_log',
      roof: [['deepslate_tile', 4], ['cobbled_deepslate', 1]],
      floor: 'spruce_planks',
      window: 'glass_pane',
      door: 'spruce_door',
      trim: 'dark_oak',
      light: 'lantern',
      chimney: [['stone_bricks', 2], ['cobblestone', 1]],
      path: [['gravel', 2], ['dirt_path', 2], ['coarse_dirt', 1]],
      plant: [['spruce_leaves', 2], ['azalea_leaves', 1]],
      carpet: [['white_carpet', 3], ['light_gray_carpet', 1]],
      bed: 'white_bed',
      flower: [['cornflower', 2], ['azure_bluet', 2], ['oxeye_daisy', 1], ['lily_of_the_valley', 1]],
      tree: 'spruce',
    },
  },
};

export const DEFAULT_STYLE = 'medieval';

export const styleFor = (id?: string) => STYLES[id ?? DEFAULT_STYLE] ?? STYLES[DEFAULT_STYLE];

/** Style palette with the spec's and the volume's overrides on top. */
export const mergePalette = (style: StylePack, ...overrides: (PaletteSpec | undefined)[]) =>
  Object.assign({}, style.palette, ...overrides) as Record<Role, Weighted>;
