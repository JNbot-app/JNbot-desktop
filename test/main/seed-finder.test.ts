/**
 * The bot's seed finder end to end on real 1.21.11 worlds, read through a fake bot world, searched
 * with the WASM threads and finished with the server's hashed seed:
 *   - nether bedrock (native/seedcracker/tests/real, SeedCaptureTest in the Fabric mod)
 *   - structure telltale blocks (native/seedcracker/tests/structures, StructureCaptureTest)
 */
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { SeedFinder } from '../../src/main/src/workers/bot/seedFinder/SeedFinder';
import { DETECTORS, StructureClues, clueSets, placements } from '../../src/main/src/workers/bot/seedFinder/structureClues';
import { Vec3 } from 'vec3';
import { parseStructures, type SeedFinderState } from '../../src/common/seedFinder';

const fixture = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../native/seedcracker/tests/real/1.21.11_-42.json'), 'utf8'),
);
const BEDROCK = 1;
const NETHERRACK = 2;
const SIZE = 256;

/** State id at a block of the captured area: bedrock, netherrack, or air outside it. */
function stateAt(x: number, y: number, z: number) {
  const dx = x - fixture.nether.x;
  const dz = z - fixture.nether.z;
  const rows: string[] | undefined = fixture.nether.layers[y];
  if (!rows || dx < 0 || dz < 0 || dx >= SIZE || dz >= SIZE) return 0;
  const digit = parseInt(rows[dz][dx >> 2], 16);
  return digit & (8 >> (dx & 3)) ? BEDROCK : NETHERRACK;
}

function fakeBot() {
  const columns: { chunkX: number; chunkZ: number }[] = [];
  for (let cx = fixture.nether.x >> 4; cx <= (fixture.nether.x + SIZE - 1) >> 4; cx++) {
    for (let cz = fixture.nether.z >> 4; cz <= (fixture.nether.z + SIZE - 1) >> 4; cz++) {
      columns.push({ chunkX: cx, chunkZ: cz });
    }
  }
  const bot = Object.assign(new EventEmitter(), {
    game: { dimension: 'the_nether' },
    registry: {
      version: { '>=': () => true },
      blocksArray: [{ maxStateId: NETHERRACK }],
      blocksByName: {
        bedrock: { minStateId: BEDROCK, maxStateId: BEDROCK },
        netherrack: { minStateId: NETHERRACK, maxStateId: NETHERRACK },
      },
    },
    world: {
      getColumns: () => columns,
      getColumn: (cx: number, cz: number) => ({
        getBlockStateId: (p: { x: number; y: number; z: number }) => stateAt(cx * 16 + p.x, p.y, cz * 16 + p.z),
      }),
    },
  });
  return bot as any;
}

describe('SeedFinder', () => {
  it('finds the seed from nether bedrock and the hashed seed', async () => {
    const states: SeedFinderState[] = [];
    const finder = new SeedFinder(fakeBot(), (state) => states.push(state), () => [
      Number(BigInt.asUintN(64, BigInt(fixture.hashedSeed)) >> 32n),
      Number(BigInt.asUintN(32, BigInt(fixture.hashedSeed))),
    ]);
    try {
      expect(finder.state.hashedSeed).toBe(true);
      expect(finder.state.ready).toBe(1);
      await expect(finder.find()).resolves.toEqual([fixture.seed]);
      expect(finder.state).toMatchObject({ phase: 'found', progress: 1, partialSeeds: [] });
      expect(states.at(-1)?.phase).toBe('found');
    } finally {
      finder.dispose();
    }
  }, 120_000);

  it('treats a zero hashed seed as hidden', () => {
    const finder = new SeedFinder(fakeBot(), () => {}, () => [0, 0]);
    expect(finder.state.hashedSeed).toBe(false);
    finder.dispose();
  });

  it('reads a pasted list of structures', () => {
    const sets = DETECTORS.map((d) => d.set);
    const text = `Trail ruins -6197, 83876
Ocean ruin -6083, 83683
Shipwreck -7485, 123823
Ruined portal -21740, 75123
Village -5247, 95448
Igloo -24716, 119653
Pillager outpost -7864, 74903

minecraft:pillager_outpost -20839 64 90281
Villages 10, -20
Castle 1, 2
Igloo 5`;
    expect(parseStructures(text, sets)).toEqual({
      structures: [
        { set: 'trail_ruins', x: -6197, z: 83876, middle: true },
        { set: 'ocean_ruin', x: -6083, z: 83683, middle: true },
        { set: 'shipwreck', x: -7485, z: 123823, middle: true },
        { set: 'ruined_portal', x: -21740, z: 75123, middle: true },
        { set: 'village', x: -5247, z: 95448, middle: true },
        { set: 'igloo', x: -24716, z: 119653, middle: true },
        { set: 'pillager_outpost', x: -7864, z: 74903, middle: true },
        { set: 'pillager_outpost', x: -20839, z: 90281, middle: true },
        { set: 'village', x: 10, z: -20, middle: true },
      ],
      unread: ['Castle 1, 2', 'Igloo 5'],
    });
  });

  describe('older versions', () => {
    it.each(['1.8.9', '1.12.2', '1.16.5', '1.18.2'])('reads a desert pyramid from %s chunks', (version) => {
      const registry = require('prismarine-registry')(version);
      const Chunk = require('prismarine-chunk')(version);
      const state = (name: string, meta?: number) => {
        const block = registry.blocksByName[name];
        return meta === undefined ? block.minStateId : (block.id << 4) | meta;
      };
      const flat = !['1.8.9', '1.12.2'].includes(version);
      const empty = () => new Chunk({ minY: -64, worldHeight: 384 });
      const pyramid = empty();
      pyramid.setBlockStateId(new Vec3(10, 64, 10), flat ? state('blue_terracotta') : state('stained_hardened_clay', 11));
      pyramid.setBlockStateId(new Vec3(10, 53, 10), state('tnt'));
      const ground = () => {
        const chunk = empty();
        chunk.setBlockStateId(new Vec3(0, 0, 0), state('bedrock'));
        return chunk;
      };
      const clues = new StructureClues(registry);
      // Light for a column not loaded yet gives an empty one before its blocks.
      if (flat) clues.scan('overworld', 2, 3, empty());
      for (let cx = 0; cx <= 4; cx++) for (let cz = 1; cz <= 5; cz++) clues.scan('overworld', cx, cz, cx === 2 && cz === 3 ? pyramid : ground());
      expect(clues.clues()).toMatchObject([{ set: 'desert_pyramid', placement: placements(registry.version).desert_pyramid }]);
      expect(clues.clues()[0].chunks).toContainEqual([2, 3]);
    });

    it('takes a structure added by hand, from anywhere in it', () => {
      const clues = new StructureClues(require('prismarine-registry')('1.16.5'));
      // The desert pyramid of the test above starts in chunk (2, 3); its middle is near (42, 58).
      clues.add('desert_pyramid', 'overworld', 50, 50);
      expect(clues.clues()).toMatchObject([{ set: 'desert_pyramid', manual: true }]);
      expect(clues.clues()[0].chunks).toContainEqual([2, 3]);
      clues.remove('desert_pyramid', 50, 50);
      expect(clues.clues()).toEqual([]);
    });

    it('uses the placements of the version', () => {
      const at = (version: string) => placements(require('prismarine-registry')(version).version);
      expect(at('1.12.2').swamp_hut.salt).toBe(at('1.12.2').desert_pyramid.salt);
      expect(at('1.12.2').village.spacing).toBe(32);
      expect(at('1.15.2').shipwreck).toMatchObject({ spacing: 16, separation: 8 });
      expect(at('1.21.11').village.spacing).toBe(34);
      expect(at('1.13.2').pillager_outpost).toBeUndefined();
    });
  });

  describe('structures', () => {
    const dir = path.join(__dirname, '../../native/seedcracker/tests/structures');
    const worlds = fs.readdirSync(dir).map((file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
    const names = [...new Set(['bedrock', 'deepslate', ...DETECTORS.flatMap((d) => [...d.blocks, ...(d.requireAny ?? []), ...(d.requireAll ?? []), ...(d.requireGroups?.flat() ?? []), ...(d.exclude ?? [])])])];
    const registry = {
      version: { '>=': () => true },
      blocksByName: Object.fromEntries(names.map((name, i) => [name, { id: i + 1, minStateId: i + 1, maxStateId: i + 1 }])),
      blocksArray: [{ maxStateId: names.length }],
    };
    const RADIUS = 40;

    /**
     * Every column within RADIUS chunks of the origin, holding the captured telltale blocks, with
     * player changes: `remove` drops blocks, `extra` adds builds (x, y, z, block name).
     */
    function columnsOf(world: any, { remove = () => false, extra = [] }: { remove?: (x: number, y: number, z: number) => boolean; extra?: [number, number, number, string][] } = {}) {
      const blocks = new Map<string, Map<number, number>>();
      const placed = extra.map(([x, y, z, name]) => ({ blocks: { [name]: [x, y, z] } }));
      for (const structure of [...world.structures, ...placed]) {
        for (const [name, flat] of Object.entries(structure.blocks as Record<string, number[]>)) {
          const state = names.indexOf(name) + 1;
          if (!state) continue;
          for (let i = 0; i < flat.length; i += 3) {
            const [x, y, z] = flat.slice(i, i + 3);
            if (remove(x, y, z)) continue;
            const key = `${x >> 4},${z >> 4}`;
            if (!blocks.has(key)) blocks.set(key, new Map());
            blocks.get(key)!.set(((y + 64) << 8) | ((z & 15) << 4) | (x & 15), state);
          }
        }
      }
      return (cx: number, cz: number) => {
        const own = blocks.get(`${cx},${cz}`) ?? new Map<number, number>();
        const sections = Array.from({ length: 24 }, (_, section) => {
          const states = new Map([...own].filter(([i]) => i >> 12 === section).map(([i, state]) => [i & 4095, state]));
          return { data: { palette: [0, ...states.values()], get: (i: number) => states.get(i) ?? 0 } };
        });
        return { minY: -64, sections, getBlockStateId: () => 0 };
      };
    }

    const setOf = (type: string) => (type === 'jungle_pyramid' ? 'jungle_temple' : DETECTORS.find((d) => type.startsWith(d.set))?.set);

    it.each(worlds.map((world) => [world.seed, world]))('every clue in world %s holds its real start chunk', (_, world) => {
      const column = columnsOf(world);
      const clues = new StructureClues(registry);
      for (let cx = -RADIUS; cx <= RADIUS; cx++) for (let cz = -RADIUS; cz <= RADIUS; cz++) clues.scan('overworld', cx, cz, column(cx, cz));
      const starts = world.structures.map((s: any) => ({ set: setOf(s.type), chunk: `${s.chunkX},${s.chunkZ}` }));
      for (const clue of clues.clues()) {
        const real = starts.filter((s: any) => s.set === clue.set).map((s: any) => s.chunk);
        expect({ clue: clue.set, at: [clue.x, clue.z], holds: clue.chunks.some(([x, z]) => real.includes(`${x},${z}`)) }).toMatchObject({ holds: true });
      }
    });

    /** Runs the finder on a world as a bot that loaded every column within RADIUS chunks. */
    async function findIn(world: any, column: ReturnType<typeof columnsOf>) {
      const columns: { chunkX: number; chunkZ: number }[] = [];
      for (let cx = -RADIUS; cx <= RADIUS; cx++) for (let cz = -RADIUS; cz <= RADIUS; cz++) columns.push({ chunkX: cx, chunkZ: cz });
      const bot = Object.assign(new EventEmitter(), {
        game: { dimension: 'overworld' },
        registry,
        world: { getColumns: () => columns, getColumn: column },
      });
      const hashed = BigInt.asUintN(64, BigInt(world.hashedSeed));
      const finder = new SeedFinder(bot as any, () => {}, () => [Number(hashed >> 32n), Number(hashed & 0xffffffffn)]);
      try {
        expect(finder.state.ready).toBe(1);
        return await finder.find();
      } finally {
        finder.dispose();
      }
    }

    const minus42 = () => worlds.find((w) => w.seed === '-42');

    it('finds a seed from the structures a bot sees around spawn', async () => {
      await expect(findIn(minus42(), columnsOf(minus42()))).resolves.toContain('-42');
    }, 600_000);

    it('is not fooled by player builds and mined structures', async () => {
      const world = minus42();
      const [chamber] = world.structures.filter((s: any) => s.type === 'trial_chambers');
      const [, , , maxX] = chamber.box;
      const column = columnsOf(world, {
        // Half of a trial chamber mined out, and a portal frame and a bell in a player's base.
        remove: (x, y, z) => x > (chamber.box[0] + maxX) / 2 && y >= chamber.box[1] && y <= chamber.box[4] && z >= chamber.box[2] && z <= chamber.box[5],
        extra: [
          [100, 70, 100, 'bell'],
          ...[0, 1, 2, 3].flatMap((i): [number, number, number, string][] => [
            [-200 + i, 70, 300, i === 1 ? 'crying_obsidian' : 'obsidian'],
            [-200 + i, 74, 300, 'obsidian'],
            [-200, 71 + i, 300, 'obsidian'],
            [-197, 71 + i, 300, 'gold_block'],
          ]),
        ],
      });
      await expect(findIn(world, column)).resolves.toContain('-42');
    }, 600_000);

    describe('rare structures', () => {
      // Temples, huts, igloos, outposts and ancient cities found with /locate, far apart, and the
      // overworld bedrock at the origin (RareStructureCaptureTest).
      const world = JSON.parse(fs.readFileSync(path.join(__dirname, '../../native/seedcracker/tests/rare/1.21.11_rare.json'), 'utf8'));
      const near = (s: any) => {
        const chunks: [number, number][] = [];
        for (let cx = (s.box[0] >> 4) - 6; cx <= (s.box[3] >> 4) + 6; cx++) for (let cz = (s.box[2] >> 4) - 6; cz <= (s.box[5] >> 4) + 6; cz++) chunks.push([cx, cz]);
        return chunks;
      };
      /** The world's columns: captured blocks, plus bedrock or deepslate on the floor at the origin. */
      function columnOf(structures: any[]) {
        const blocks = columnsOf({ structures });
        const [bedrock, deepslate] = [names.indexOf('bedrock') + 1, names.indexOf('deepslate') + 1];
        return (cx: number, cz: number) => ({
          ...blocks(cx, cz),
          getBlockStateId: ({ x, y, z }: { x: number; y: number; z: number }) => {
            const rows: string[] | undefined = world.bedrock[y];
            const [bx, bz] = [cx * 16 + x, cz * 16 + z];
            if (!rows || bx < 0 || bz < 0 || bx >= 64 || bz >= 64) return 0;
            return parseInt(rows[bz][bx >> 2], 16) & (8 >> (bx & 3)) ? bedrock : deepslate;
          },
        });
      }

      it.each(world.structures.map((s: any) => [s.type, s.chunkX, s.chunkZ, s]) as [string, number, number, any][])('finds the %s at chunk %i, %i where it started', (type, cx, cz, s: any) => {
        const column = columnOf([s]);
        const clues = new StructureClues(registry);
        for (const [x, z] of near(s)) clues.scan('overworld', x, z, column(x, z));
        const mine = clues.clues().filter((clue) => clue.set === setOf(type as string));
        expect(mine).toHaveLength(1);
        expect(mine[0].chunks).toContainEqual([cx, cz]);
      });

      it('finds the full seed without the hash, from far apart structures and overworld bedrock', async () => {
        const column = columnOf(world.structures);
        const columns = [...world.structures.flatMap(near), ...[0, 1, 2, 3].flatMap((x) => [0, 1, 2, 3].map((z) => [x, z]))].map(([chunkX, chunkZ]) => ({ chunkX, chunkZ }));
        const bot = Object.assign(new EventEmitter(), { game: { dimension: 'overworld' }, registry, world: { getColumns: () => columns, getColumn: column } });
        const finder = new SeedFinder(bot as any, () => {}, () => [0, 0]);
        try {
          expect(finder.state).toMatchObject({ hashedSeed: false, floorBedrock: true, ready: 1 });
          await expect(finder.find()).resolves.toEqual([world.seed]);
        } finally {
          finder.dispose();
        }
      }, 600_000);

      it('ignores unlit player portals without crying obsidian or gold, and mineshafts deep below shipwrecks', () => {
        const portalWorld = { structures: [] };
        // An unlit player portal with netherrack nearby (no crying obsidian or gold) must not be flagged.
        const extra: [number, number, number, string][] = [
          ...[0, 1, 2, 3].flatMap((i): [number, number, number, string][] => [
            [16 + i, 70, 16, 'obsidian'],
            [16 + i, 74, 16, 'obsidian'],
            [16, 71 + i, 16, 'obsidian'],
            [19, 71 + i, 16, 'obsidian'],
          ]),
          [17, 69, 17, 'netherrack'],
          // A 6x5 shipwreck at y=50 (planks + stairs + trapdoor) with a mineshaft rail far below at y=-20.
          ...[0, 1, 2, 3, 4, 5].flatMap((dx) => [0, 1, 2, 3, 4].map((dz): [number, number, number, string] => [80 + dx, 50, 80 + dz, 'oak_planks'])),
          [81, 51, 81, 'oak_stairs'],
          [82, 51, 82, 'oak_trapdoor'],
          [82, -20, 82, 'rail'],
          // Trees (logs only) and a simple wooden floor (planks only) below y=58 must not trigger shipwreck.
          ...[0, 1, 2, 3, 4, 5].flatMap((dx) => [0, 1, 2, 3, 4].map((dz): [number, number, number, string] => [144 + dx, 50, 80 + dz, 'oak_log'])),
          ...[0, 1, 2, 3, 4, 5].flatMap((dx) => [0, 1, 2, 3, 4].map((dz): [number, number, number, string] => [144 + dx, 50, 144 + dz, 'oak_planks'])),
        ];
        const col = columnsOf(portalWorld, { extra });
        const clues = new StructureClues(registry);
        for (let cx = -1; cx <= 12; cx++) for (let cz = -1; cz <= 12; cz++) clues.scan('overworld', cx, cz, col(cx, cz));
        expect(clues.clues().map((c) => c.set)).toEqual(['shipwreck']);
      });

      it('reads overworld bedrock floor in custom-named dimensions and drops noisy structure sets', () => {
        // Custom dimension name (e.g. Paper/Folia multi-world) with minY < 0 still reads bedrock floor.
        const column = columnOf([]);
        const columns = [0, 1, 2, 3].flatMap((chunkX) => [0, 1, 2, 3].map((chunkZ) => ({ chunkX, chunkZ })));
        const bot = Object.assign(new EventEmitter(), { game: { dimension: 'donutsmp_eu' }, registry, world: { getColumns: () => columns, getColumn: column } });
        const finder = new SeedFinder(bot as any, () => {}, () => [0, 0]);
        try {
          expect(finder.state.floorBedrock).toBe(true);
        } finally {
          finder.dispose();
        }

        // clueSets includes a subset that drops an entire structure type when another set is enough.
        const col = columnsOf(minus42());
        const clues = new StructureClues(registry);
        for (let cx = -RADIUS; cx <= RADIUS; cx++) for (let cz = -RADIUS; cz <= RADIUS; cz++) clues.scan('overworld', cx, cz, col(cx, cz));
        const all = clues.clues();
        const sets = clueSets(all, { hashed: true, gpu: true });
        expect(sets.some((set) => !set.some((c) => c.set === 'ruined_portal'))).toBe(true);
      });

      describe('on a server that hides the hash and flattens bedrock (DonutSMP)', () => {
        const seed = '6608149111735331168';
        /** A finder on a flat-bedrock overworld whose biomes are what Minecraft 1.21.11 itself gives the seed (native/seedcracker/tests/biomes). */
        function finderSeeing(seen: [string, number, number][]) {
          const rows = fs.readFileSync(path.join(__dirname, '../../native/seedcracker/tests/biomes/1.21.11_6608149111735331168.csv'), 'utf8')
            .trim().split('\n').map((line) => line.split(',')).filter((_, i) => i % 53 === 0);
          const names = [...new Set(rows.map((r) => r[2]))];
          const biomeAt = new Map(rows.map(([qx, qz, name]) => [`${(+qx - 2) / 4},${(+qz - 2) / 4}`, names.indexOf(name)]));
          const columns = [...biomeAt.keys()].map((key) => key.split(',').map(Number)).map(([chunkX, chunkZ]) => ({ chunkX, chunkZ }));
          const bot = Object.assign(new EventEmitter(), {
            game: { dimension: 'overworld' },
            registry: { ...registry, biomes: Object.fromEntries(names.map((name, i) => [i, { name: `minecraft:${name}` }])) },
            world: {
              getColumns: () => columns,
              getColumn: (cx: number, cz: number) => ({
                minY: -64,
                worldHeight: 384,
                sections: [{ solidBlockCount: 1, data: { palette: [0] } }],
                getBlockStateId: () => 0,
                getBiome: ({ y }: { y: number }) => (y === 319 ? biomeAt.get(`${cx},${cz}`) : -1),
              }),
            },
          });
          const finder = new SeedFinder(bot as any, () => {}, () => [0, 0]);
          // As pasted in the app: the finder's own list of structure middles.
          finder.addStructures(parseStructures(seen.map(([set, x, z]) => `${set} ${x}, ${z}`).join('\n'), finder.state.sets).structures);
          return finder;
        }

        it('finds the full seed from the structures and biomes a bot saw', async () => {
          const finder = finderSeeing([
            ['ocean_ruin', -147395, 181539], ['ocean_ruin', -131362, 191379], ['ruined_portal', -125125, 193336],
            ['ruined_portal', -131184, 191434], ['pillager_outpost', -127288, 195816], ['pillager_outpost', -135478, 192329],
            ['shipwreck', -148923, 197039], ['igloo', -139629, 177317], ['pillager_outpost', -138455, 191767],
          ]);
          try {
            expect(finder.state).toMatchObject({ hashedSeed: false, floorBedrock: false, biomes: true, ready: 1 });
            await expect(finder.find()).resolves.toEqual([seed]);
            expect(finder.state.seconds).toBeLessThan(20);
          } finally {
            finder.dispose();
          }
        }, 60_000);

        it('gets past two misread structures within seconds', async () => {
          // A ruined portal and a village bell no generated structure explains.
          const finder = finderSeeing([
            ['trail_ruins', -6197, 83876], ['ocean_ruin', -6083, 83683], ['ocean_ruin', -9266, 86512], ['shipwreck', -7485, 123823],
            ['shipwreck', -9004, 86672], ['ruined_portal', -21740, 75123], ['ruined_portal', -3508, 86797], ['ruined_portal', -9274, 86550],
            ['village', -5247, 95448], ['igloo', -24716, 119653], ['pillager_outpost', -7864, 74903], ['pillager_outpost', -20839, 90281],
          ]);
          try {
            expect(finder.state.ready).toBe(1);
            await expect(finder.find()).resolves.toEqual([seed]);
            expect(finder.state.seconds).toBeLessThan(10);
          } finally {
            finder.dispose();
          }
        }, 900_000);

        it('finds the seed from nine structures with two misread', async () => {
          // The seven right ones leave hundreds of low parts: the biomes check them all.
          const finder = finderSeeing([
            ['trail_ruins', -6197, 83876], ['shipwreck', -9004, 86672], ['ruined_portal', -21740, 75123], ['ruined_portal', -3508, 86797],
            ['ruined_portal', -9274, 86550], ['village', -5247, 95448], ['igloo', -24716, 119653], ['pillager_outpost', -7864, 74903],
            ['pillager_outpost', -20839, 90281],
          ]);
          try {
            await expect(finder.find()).resolves.toEqual([seed]);
          } finally {
            finder.dispose();
          }
        }, 900_000);

        it('waits for enough structures to get past a misread one, then finds the seed', async () => {
          // No outpost starts in that chunk with this seed.
          const seen: [string, number, number][] = [
            ['pillager_outpost', -127288, 193336], ['pillager_outpost', -135478, 192329], ['igloo', -139629, 177317],
            ['shipwreck', -138460, 183304], ['shipwreck', -131564, 191081], ['ruined_portal', -134043, 192294], ['ruined_portal', -133562, 178764],
          ];
          const few = finderSeeing(seen);
          expect(few.state.ready).toBeLessThan(1);
          few.dispose();
          const finder = finderSeeing([...seen, ['ocean_ruin', -131362, 191379], ['shipwreck', -148923, 197039]]);
          try {
            expect(finder.state.ready).toBe(1);
            await expect(finder.find()).resolves.toEqual([seed]);
            expect(finder.state.seconds).toBeLessThan(20);
          } finally {
            finder.dispose();
          }
        }, 60_000);
      });

      it('restarts a long search with structures added meanwhile', async () => {
        // The fewest structures that allow a search (the vaguest first), then the rest added by hand.
        const all = [...world.structures].reverse();
        const states: SeedFinderState[] = [];
        for (let count = 1; count <= all.length; count++) {
          const shown = all.slice(0, count);
          const column = columnOf(shown);
          const columns = [...shown.flatMap(near), ...[0, 1, 2, 3].flatMap((x) => [0, 1, 2, 3].map((z) => [x, z]))].map(([chunkX, chunkZ]) => ({ chunkX, chunkZ }));
          const bot = Object.assign(new EventEmitter(), { game: { dimension: 'overworld' }, registry, world: { getColumns: () => columns, getColumn: column } });
          const finder = new SeedFinder(bot as any, (state) => states.push(state), () => [0, 0]);
          try {
            if (finder.state.ready < 1 && finder.state.estimate === undefined) continue;
            const found = finder.find({ wait: false });
            for (const s of all.slice(count)) finder.addStructures([{ set: setOf(s.type)!, x: (s.box[0] + s.box[3]) / 2, z: (s.box[2] + s.box[5]) / 2 }]);
            await expect(found).resolves.toEqual([world.seed]);
            expect(Math.max(...states.map((state) => state.searchStructures ?? 0))).toBeGreaterThan(count);
            return;
          } finally {
            finder.dispose();
          }
        }
        throw new Error('No set of structures allowed a search.');
      }, 600_000);
    });
  });
});
