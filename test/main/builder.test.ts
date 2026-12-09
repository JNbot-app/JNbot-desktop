import minecraftData from 'minecraft-data';
import { Blueprint, parseState } from '../../src/common/builder/blueprint';
import { buildFromSpec } from '../../src/common/builder/engine';
import { EXAMPLE_SPECS } from '../../src/common/builder/examples';
import { readNbt, writeNbt } from '../../src/common/builder/nbt';
import { nearestBlock } from '../../src/common/builder/colors';
import { decodeRoot, encodeRoot } from '../../src/common/builder/schematic';
import { validateSpec, type BuildSpec } from '../../src/common/builder/spec';
import { STYLES } from '../../src/common/builder/styles';

const mc = minecraftData('1.21.1');

/** Problems with a block state according to the game's own block data. */
function invalidState(state: string): string | undefined {
  const { name, props } = parseState(state);
  const block = mc.blocksByName[name];
  if (!block) return `unknown block ${name}`;
  for (const [key, value] of Object.entries(props)) {
    const def = (block.states ?? []).find((s: any) => s.name === key);
    if (!def) return `${name} has no property ${key}`;
    const values = def.type === 'bool' ? ['true', 'false'] : def.values?.map(String);
    if (values && !values.includes(value)) return `${name}[${key}=${value}] is not valid`;
  }
  return undefined;
}

describe('architecture engine', () => {
  it('builds every example spec with valid, attached blocks', () => {
    for (const [id, spec] of Object.entries(EXAMPLE_SPECS)) {
      const { blueprint, warnings } = buildFromSpec(spec);
      // The island floats by design.
      if (id !== 'island') expect(warnings).toEqual([]);
      expect(blueprint.palette.map(invalidState).filter(Boolean)).toEqual([]);
      expect(blueprint.blockCount).toBeGreaterThan(150);
    }
  });

  it('only uses blocks that exist across all styles, shapes and roof types', () => {
    const styles = Object.keys(STYLES);
    const shapes = ['rect', 'L', 'octagon', 'circle'] as const;
    const roofs = ['gable', 'hip', 'gambrel', 'lean_to', 'flat', 'cone', 'dome', 'pyramid'] as const;
    const count = Math.max(styles.length, shapes.length, roofs.length);
    for (let i = 0; i < count; i++) {
      const { blueprint } = buildFromSpec({
        style: styles[i % styles.length],
        volumes: [{ id: 'a', shape: shapes[i % shapes.length], size: [11, 9], floors: 2, roof: { type: roofs[i % roofs.length] } }],
      } as unknown as BuildSpec);
      expect(blueprint.palette.map(invalidState).filter(Boolean)).toEqual([]);
    }
  });

  it('reports readable spec errors', () => {
    expect(validateSpec({ parts: [] })).toEqual(['"parts" must be a non-empty array']);
    expect(validateSpec({ volumes: [{ id: 'a', size: [2, 9] }, { id: 'b', size: [5, 5], at: 'x.s' }] })).toEqual([
      'parts[0].volumes[0].size must be [x, z] integers between 3 and 64',
      'parts[0].volumes[1].at must reference an earlier volume id (got "x")',
    ]);
    expect(validateSpec({
      materials: { skin: 'green_wool' },
      parts: [
        { type: 'blob', balls: [[0, 1, 0]] },
        { type: 'pixels', rows: ['ab'], legend: { a: '$skin' } },
        { type: 'box', from: [0, 0, 0], to: [1, 1, 1], block: [['stone', 1], ['ruby_block', 1]] },
        { type: 'spaceship' },
      ],
    })).toEqual([
      'parts[0] (blob) needs "block"',
      'parts[0].balls must be [[x, y, z, radius], ...]',
      'parts[1]: characters missing from legend: b',
      'parts[2].block: "ruby_block" is not a Minecraft block',
      expect.stringContaining('parts[3].type must be one of box, ellipsoid'),
    ]);
  });
});

describe('parts', () => {
  const build = (spec: object) => buildFromSpec(spec as BuildSpec).blueprint;
  const names = (bp: Blueprint) => bp.materials().map(([n]) => n);

  it('renders every part type with valid states', () => {
    const bp = build({
      parts: [
        { type: 'terrain', size: [30, 30], height: 3, depth: 4 },
        { type: 'box', from: [-3, 1, -3], to: [3, 5, 3], block: 'stone_bricks', hollow: true },
        { type: 'ellipsoid', center: [0, 9, 0], radius: [4, 3, 4], half: 'top', block: 'copper_block' },
        { type: 'cylinder', base: [8, 1, 8], radius: 3, radiusTop: 0, height: 6, sides: 4, block: 'sandstone' },
        { type: 'torus', center: [-8, 4, 8], radius: 3, thickness: 1, axis: 'z', block: 'gold_block' },
        { type: 'tube', points: [[-8, 1, -8], [-6, 6, -6], [-2, 8, -8]], radius: [1.5, 1, 0.5], block: 'oak_log' },
        { type: 'blob', balls: [[8, 3, -8, 2], [10, 4, -8, 2]], block: 'moss_block' },
        { type: 'sheet', points: [[0, 12, 0], [6, 16, 0], [6, 12, 4]], block: 'white_wool', mirror: 'x' },
        { type: 'pixels', pos: [-4, 14, -10], rows: ['rr', 'r.'], legend: { r: 'red_concrete' }, scale: 2 },
        { type: 'voxels', pos: [12, 1, 0], layers: [['ab'], ['a.']], legend: { a: 'oak_planks', b: 'oak_stairs[facing=east]' } },
        { type: 'text', pos: [-6, 20, 0], text: 'Hi!', block: 'black_concrete' },
        { type: 'tree', pos: [12, 1, 12], kind: 'spruce' },
        { type: 'block', block: 'lantern', scatter: { count: 5, radius: 10 } },
        { type: 'building', pos: [-14, 0, 6], volumes: [{ id: 'hut', size: [5, 5] }], interior: 'none', details: ['no:garden', 'no:trees'] },
      ],
    });
    expect(bp.palette.map(invalidState).filter(Boolean)).toEqual([]);
    for (const n of ['grass_block', 'copper_block', 'gold_block', 'red_concrete', 'black_concrete', 'spruce_log', 'lantern', 'white_wool']) {
      expect(names(bp)).toContain(n);
    }
  });

  it('mirrors, repeats and rotates with directional states', () => {
    const stair = { type: 'block', pos: [3, 1, 0], block: 'oak_stairs[facing=east,half=bottom,shape=straight]' };
    const mirrored = build({ parts: [{ ...stair, mirror: 'x' }] });
    expect(mirrored.size).toEqual([7, 1, 1]);
    expect(mirrored.get(0, 0, 0)).toContain('facing=west');
    expect(mirrored.get(6, 0, 0)).toContain('facing=east');
    const turned = build({ parts: [{ type: 'group', rotate: 90, parts: [stair] }] });
    expect(turned.get(0, 0, 0)).toContain('facing=south');
    const corners = build({ parts: [{ type: 'block', pos: [4, 1, 4], block: 'stone', repeat: { count: 4, rotate: 90 } }] });
    expect(corners.size).toEqual([9, 1, 9]);
    expect(corners.blockCount).toBe(4);
  });

  it('snaps parts to uneven ground and levels the site', () => {
    const hill = { type: 'terrain', size: [40, 40], height: 6, roughness: 1 };
    const bp = build({
      parts: [
        hill,
        { type: 'cylinder', base: [6, 30, 0], radius: 4, height: 1, block: 'water', snap: 'ground' },
        { type: 'box', from: [-15, 30, -2], to: [-2, 30, -2], block: 'dirt_path', snap: 'surface' },
      ],
    });
    const water: number[][] = [];
    bp.forEach((x, y, z, s) => s === 'water' && water.push([x, y, z]));
    // One flat level, open to the sky, nothing around it to spill into.
    expect(new Set(water.map(([, y]) => y)).size).toBe(1);
    for (const [x, y, z] of water) {
      expect(bp.get(x, y + 1, z)).toBe('air');
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) expect(bp.get(x + dx, y, z + dz)).not.toBe('air');
      expect(bp.get(x, y - 1, z)).not.toBe('air');
    }
    // The path lies in the surface everywhere: ground below, open above.
    let path = 0;
    bp.forEach((x, y, z, s) => {
      if (s !== 'dirt_path') return;
      path++;
      expect(bp.get(x, y - 1, z)).not.toBe('air');
      expect(bp.get(x, y + 1, z)).toMatch(/^(air|short_grass)/);
    });
    expect(path).toBe(14);
  });

  it('turns colors into the closest-looking block', () => {
    expect(nearestBlock('#ff0000')).toMatch(/red|redstone/);
    expect(nearestBlock('#0000ff')).toBe('blue_wool');
    expect(nearestBlock('#808080')).toBe('stone');
    expect(nearestBlock('#8b4513/wool')).toBe('brown_wool');
    const bp = build({
      materials: { skin: [['#3c8c3c', 3], ['#2e6e2e', 1]] },
      parts: [
        { type: 'pixels', rows: ['ab'], legend: { a: '#ffffff', b: '$skin' } },
        { type: 'building', pos: [0, 0, 6], volumes: [{ id: 'm', size: [5, 5] }], palette: { wall: '#ffd700/concrete' }, interior: 'none', details: ['no:garden', 'no:trees'] },
      ],
    });
    expect(bp.palette.map(invalidState).filter(Boolean)).toEqual([]);
    expect(names(bp)).toEqual(expect.arrayContaining(['snow_block', 'yellow_concrete']));
    expect(names(bp).some((n) => n.startsWith('#'))).toBe(false);
    expect(validateSpec({ parts: [{ type: 'block', block: '#ff0000/banana' }] })).toEqual([expect.stringContaining('no block in the family')]);
  });

  it('lays out block mixes in patterns', () => {
    const mix = [['white_wool', 1], ['black_wool', 1]];
    const row = (pattern: unknown) => {
      const bp = build({ parts: [{ type: 'box', from: [0, 0, 0], to: [7, 0, 0], block: mix, pattern }] });
      return Array.from({ length: 8 }, (_, x) => (bp.get(x, 0, 0) === 'white_wool' ? 'w' : 'b')).join('');
    };
    expect(row('checker')).toBe('wbwbwbwb');
    expect(row({ type: 'stripes', size: 2, axis: 'x' })).toBe('wwbbwwbb');
    const patches = build({ parts: [{ type: 'box', from: [0, 0, 0], to: [29, 0, 29], block: mix, pattern: { type: 'patches', size: 6 } }] });
    // Blobs: most neighbors share a block, unlike the default speckle.
    let same = 0;
    for (let x = 0; x < 29; x++) for (let z = 0; z < 30; z++) if (patches.get(x, 0, z) === patches.get(x + 1, 0, z)) same++;
    expect(same / (29 * 30)).toBeGreaterThan(0.85);
    expect(validateSpec({ parts: [{ type: 'block', block: 'stone', pattern: 'dots' }] })).toEqual([expect.stringContaining('pattern must be one of')]);
  });

  it('carves, paints and fills', () => {
    const bp = build({
      parts: [
        { type: 'box', from: [0, 1, 0], to: [4, 4, 4], block: 'stone' },
        { type: 'box', from: [2, 1, 0], to: [2, 2, 4], mode: 'carve' },
        { type: 'box', from: [0, 4, 0], to: [9, 4, 4], block: 'red_wool', mode: 'paint' },
        { type: 'box', from: [0, 1, 0], to: [4, 5, 4], block: 'glass', mode: 'fill' },
      ],
    });
    expect(bp.get(2, 0, 2)).toBe('glass');
    expect(bp.get(0, 3, 0)).toBe('red_wool');
    expect(bp.get(0, 4, 0)).toBe('glass');
    expect(bp.size).toEqual([5, 5, 5]);
  });
});

describe('schematics', () => {
  const sample = () => {
    const bp = new Blueprint([5, 4, 3]);
    // More than 16 states so Litematica entries straddle 64-bit longs (5 bits each).
    for (let i = 0; i < 40; i++) bp.set(i % 5, Math.floor(i / 15), Math.floor(i / 5) % 3, `stone_slab[type=${['top', 'bottom', 'double'][i % 3]}]`);
    const colors = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
    colors.forEach((c, i) => bp.set(i % 5, 3, i % 3, `${c}_wool`));
    bp.set(4, 3, 2, 'oak_stairs[facing=north,half=bottom,shape=straight]');
    return bp;
  };

  it.each(['schem', 'litematic'] as const)('round-trips blocks and paintings in %s', (format) => {
    const bp = sample();
    bp.entities.push({ id: 'painting', pos: [2, 2, 1], facing: 'north', variant: 'kebab' } as any);
    const back = decodeRoot(readNbt(writeNbt(encodeRoot(bp, format))));
    expect(back.size).toEqual(bp.size);
    bp.forEach((x, y, z, state) => expect(back.get(x, y, z)).toBe(state));
    expect(back.blockCount).toBe(bp.blockCount);
    expect(back.entities).toEqual(bp.entities);
  });
});
