/**
 * Finds the world seed from what a bot sees (Java 1.8+), in any dimension.
 *
 *   - Nether bedrock (1.18+, floor y 1-4, roof y 123-126) gives the low 48 bits from anywhere in the
 *     nether, within seconds. A bedrock block is always trusted (survival players cannot place it);
 *     a block without bedrock only counts when it is a natural nether block, so holes players dug,
 *     for example through the roof, are left out instead of misleading the search.
 *   - Structures (structureClues.ts) give the low 48 bits too, in the overworld or the nether. One
 *     structure says little, so the bot has to see several; walking or flying around adds more.
 *     A structure may be a build or a mined one: the search then tries sets of clues without it.
 *   - The hashed seed the server sends on join (1.15+) gives the top 16 bits.
 *   - Overworld bedrock (1.18+, y -63 to -60) cannot be reversed (it mixes all 64 seed bits), but it picks
 *     the top 16 bits too: for servers that hide the hash or send a fake one.
 *   - Overworld biomes (1.18+, biomeClues.ts) pick the top 16 bits as well, when bedrock is flattened too.
 *
 * A structure search may run on some of the structures; what it finds is scored on all of them, and
 * only the low 48 bits that explain the most get their top 16 bits checked (a second or so each).
 *
 * Before 1.18 bedrock did not depend on the seed, and before 1.15 there is no hash: only the low
 * 48 bits can be found there.
 *
 * Collecting starts on the first use and goes on while the bot moves. A structure search restarts
 * when structures found or added meanwhile make it faster.
 */
import type { Bot } from 'mineflayer';
import { BiomeClues } from './biomeClues';
import { THREADS, canFinish, crack, finish, type Candidate, type CrackRun, type Finisher, type GpuRunner, type SearchInput } from './cracker';
import { StructureClues, clueSets, hasBlocks, structureBits } from './structureClues';
import { IDLE_SEED_FINDER, type AddedStructure, type SeedFinderState } from '../../../../../common/seedFinder';

const LAYERS = [1, 2, 3, 4, 123, 124, 125, 126];
/** Natural nether blocks that can sit where bedrock may generate. */
const NATURAL = [
  'netherrack',
  'basalt',
  'blackstone',
  'soul_sand',
  'soul_soil',
  'magma_block',
  'lava',
  'nether_quartz_ore',
  'nether_gold_ore',
  'ancient_debris',
  'gravel',
];
/** Enough for the fast search; more only costs memory (4 ints per block). */
const MAX_BLOCKS = 1_500_000;
/** Bedrock information for a unique, fast search. */
const BEDROCK_BITS = 120;
/** Longest search that can be started before the bar is full, in seconds. */
const MAX_EARLY_SECONDS = 4 * 3600;
/** Overworld floor information that picks one top part out of 65536 (and rules out Xoroshiro near-twins). */
const FLOOR_BITS = 128;
/** Bedrock-only floor blocks (y -60..-63): ~32 chunks (~16k blocks) cannot be faked and break even Xoroshiro near-twins. */
const MAX_FLOOR_BLOCKS = 16384;
/** Most low parts whose top bits are checked at once: one per thread, as each takes a second or so. */
const MAX_FINISH = THREADS;
/** Most low parts shown when nothing finished them. */
const MAX_PARTIAL = 64;
/** Structure information that chance matches of a search set seldom explain: such low parts are checked at once. */
const SURE_BITS = 44;
/**
 * Low parts close to the seed (one chunk off in most regions) explain a few bits less than it, so
 * only the low parts within this of the best one are checked.
 */
const TWIN_BITS = 3;
/** Structure information that leaves one low part, without anything to check it. */
const UNIQUE_BITS = 54;

const NONE = 0;
const BEDROCK = 1;
const OPEN = 2;

/** Chance that bedrock generates at y, from the nether's vertical gradients. */
function bedrockChance(y: number) {
  return y <= 4 ? 1 - y / 5 : (y - 122) / 5;
}

export class SeedFinder {
  readonly #bot: Bot;
  readonly #publish: (state: SeedFinderState) => void;
  readonly #hashedSeed: () => unknown;
  readonly #gpuRunner: GpuRunner | undefined;
  /** The GPU answered: structure searches run there. */
  #gpu = false;
  /** Bedrock and climate biomes depend on the seed (1.18+). */
  readonly #bedrock: boolean;
  readonly #structures: StructureClues;
  readonly #biomes: BiomeClues;
  #kinds: Uint8Array = new Uint8Array(0);
  #blocks = new Int32Array(1 << 16);
  #count = 0;
  #columns = new Set<string>();
  #bits = { floor: 0, roof: 0 };
  #lowBedrock = 0;
  #flatBedrock = false;
  #floor = new Int32Array(MAX_FLOOR_BLOCKS * 4);
  #floorCount = 0;
  #floorBits = 0;
  #floorColumns = new Set<string>();
  #hashed: bigint | null = null;
  #run: CrackRun<unknown> | null = null;
  #finding: Promise<string[]> | null = null;
  #stopped = false;
  /** The finisher partial seeds were last checked with (see #upgrade). */
  #finishedWith = '';
  /** The clues the running structure search uses (null: none runs), when it started, and whether to restart it. */
  #searchKey: string | null = null;
  #searchStarted = 0;
  #restart = false;
  /** New chunks were read since the clues were last counted. */
  #seen = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #state: SeedFinderState;
  readonly #dispose: (() => void)[] = [];
  #waiters: (() => boolean)[] = [];

  /** `hashedSeed` returns the last one the server sent on login or respawn. */
  constructor(bot: Bot, publish: (state: SeedFinderState) => void, hashedSeed: () => unknown, gpu?: GpuRunner) {
    this.#bot = bot;
    this.#publish = publish;
    this.#hashedSeed = hashedSeed;
    this.#gpuRunner = gpu;
    this.#bedrock = bot.registry.version['>=']('1.18');
    this.#structures = new StructureClues(bot.registry as any);
    this.#biomes = new BiomeClues(bot.registry as any);
    this.#state = { ...IDLE_SEED_FINDER, phase: 'collecting', sets: this.#structures.sets };
    this.#readKinds();
    const onLoad = (corner: { x: number; z: number }) => this.#scan(corner.x >> 4, corner.z >> 4);
    bot.on('chunkColumnLoad', onLoad);
    this.#dispose.push(() => bot.off('chunkColumnLoad', onLoad));
    this.refresh();
    void gpu?.(null).then(({ error }) => {
      this.#gpu = !error;
      if (this.#gpu) this.#update(this.#progress());
    });
  }

  get state(): SeedFinderState {
    return this.#state;
  }

  #update(change: Partial<SeedFinderState>, force = true) {
    this.#state = { ...this.#state, ...change };
    if (this.#waiters.length) this.#waiters = this.#waiters.filter((check) => !check());
    if (force) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
      this.#publish(this.#state);
    } else {
      // At most 4 updates a second while scanning or searching; the last one always goes out.
      this.#timer ??= setTimeout(() => {
        this.#timer = undefined;
        if (this.#seen) this.#update(this.#progress());
        else this.#publish(this.#state);
      }, 250);
    }
  }

  /** Block state id → NONE / BEDROCK / OPEN. */
  #readKinds() {
    const { registry } = this.#bot;
    const kinds = new Uint8Array((registry.blocksArray.at(-1)?.maxStateId ?? 0) + 1);
    const mark = (name: string, kind: number) => {
      const block = registry.blocksByName[name];
      if (block) kinds.fill(kind, block.minStateId, (block.maxStateId ?? block.minStateId) + 1);
    };
    NATURAL.forEach((name) => mark(name, OPEN));
    mark('bedrock', BEDROCK);
    this.#kinds = kinds;
  }

  /** Rereads the hashed seed after a login or respawn and reads the chunks already loaded. */
  refresh() {
    this.#biomes.refresh();
    const hashed = toBigInt(this.#hashedSeed());
    // Servers that hide the seed send 0.
    this.#hashed = hashed === 0n ? null : hashed;
    for (const { chunkX, chunkZ } of (this.#bot.world as any).getColumns()) this.#scan(Number(chunkX), Number(chunkZ));
    this.#update({ hashedSeed: this.#hashed !== null, ...this.#progress() });
  }

  #scan(cx: number, cz: number) {
    const column = (this.#bot.world as any).getColumn(cx, cz);
    if (!column || !hasBlocks(column)) return;
    const dimension = String(this.#bot.game?.dimension ?? '');
    const structures = this.#structures.scan(dimension, cx, cz, column);
    const isNether = dimension.endsWith('nether');
    const isOverworld = !isNether && !dimension.endsWith('end') && (dimension.endsWith('overworld') || (column.minY ?? 0) < 0);
    const bedrock = this.#bedrock && (isNether ? this.#scanBedrock(cx, cz, column) : isOverworld && this.#scanFloor(cx, cz, column));
    const biome = this.#bedrock && isOverworld && this.#biomes.scan(cx, cz, column);
    if (!structures && !bedrock && !biome) return;
    this.#seen = true;
    this.#update({}, false);
  }

  /** Reads the nether bedrock layers of a column; false when it was read before. */
  #scanBedrock(cx: number, cz: number, column: any) {
    const key = `${cx},${cz}`;
    if (this.#columns.has(key) || this.#count >= MAX_BLOCKS) return false;
    this.#columns.add(key);
    const pos = { x: 0, y: 0, z: 0 };
    for (const y of LAYERS) {
      const chance = bedrockChance(y);
      const surface = y <= 4 ? 'floor' : 'roof';
      pos.y = y;
      for (pos.x = 0; pos.x < 16; pos.x++) {
        for (pos.z = 0; pos.z < 16; pos.z++) {
          const kind = this.#kinds[column.getBlockStateId(pos)];
          if (kind === NONE) continue;
          this.#push(cx * 16 + pos.x, y, cz * 16 + pos.z, kind === BEDROCK);
          this.#bits[surface] -= Math.log2(kind === BEDROCK ? chance : 1 - chance);
          if (kind === BEDROCK && y <= 4) this.#lowBedrock++;
        }
      }
    }
    // Paper's flat-bedrock option leaves y 1-4 empty: nothing to read in the nether then.
    this.#flatBedrock = this.#columns.size >= 16 && this.#lowBedrock === 0 && this.#bits.floor > 0;
    return true;
  }

  /** Reads the overworld bedrock floor of a column (bedrock blocks only, highest y first). */
  #scanFloor(cx: number, cz: number, column: any) {
    const key = `${cx},${cz}`;
    if (this.#floorColumns.has(key) || this.#floorCount >= MAX_FLOOR_BLOCKS) return false;
    this.#floorColumns.add(key);
    const pos = { x: 0, y: 0, z: 0 };
    // Start at y = -60 (2.32 bits/bedrock) down to -63 so a single chunk gives 100+ un-fakeable bits.
    for (pos.y = -60; pos.y >= -63 && this.#floorCount < MAX_FLOOR_BLOCKS; pos.y--) {
      const chance = 1 - (pos.y + 64) / 5;
      const bits = -Math.log2(chance);
      for (pos.x = 0; pos.x < 16 && this.#floorCount < MAX_FLOOR_BLOCKS; pos.x++) {
        for (pos.z = 0; pos.z < 16 && this.#floorCount < MAX_FLOOR_BLOCKS; pos.z++) {
          if (this.#kinds[column.getBlockStateId(pos)] !== BEDROCK) continue;
          this.#floor.set([cx * 16 + pos.x, pos.y, cz * 16 + pos.z, 1], this.#floorCount * 4);
          this.#floorCount++;
          this.#floorBits += bits;
        }
      }
    }
    return true;
  }

  /** The overworld floor, when it can finish a search. */
  #floorBlocks() {
    return this.#floorBits >= FLOOR_BITS ? this.#floor.subarray(0, this.#floorCount * 4) : undefined;
  }

  #push(x: number, y: number, z: number, bedrock: boolean) {
    if (this.#count * 4 + 4 > this.#blocks.length) {
      const grown = new Int32Array(this.#blocks.length * 2);
      grown.set(this.#blocks);
      this.#blocks = grown;
    }
    this.#blocks.set([x, y, z, bedrock ? 1 : 0], this.#count * 4);
    this.#count++;
  }

  #bedrockBits() {
    return this.#flatBedrock ? 0 : Math.max(this.#bits.floor, this.#bits.roof);
  }

  #progress(): Partial<SeedFinderState> {
    this.#seen = false;
    const clues = this.#structures.clues();
    const finisher = this.#finisher();
    const bits = structureBits(clues, { hashed: canFinish(finisher), gpu: this.#gpu });
    const bedrock = this.#bedrockBits() >= BEDROCK_BITS;
    const ready = Math.min(1, Math.max(this.#bedrockBits() / BEDROCK_BITS, bits.ready));
    const early = ready < 1 && bits.enough && bits.seconds <= MAX_EARLY_SECONDS;
    if (this.#searchKey !== null && !this.#restart && clueKey(clues) !== this.#searchKey && bits.enough) {
      // Restart when the new clues finish sooner than what is left of the running search.
      const { progress } = this.#state;
      const left = progress > 0.01 ? (((Date.now() - this.#searchStarted) / 1000) * (1 - progress)) / progress : Infinity;
      if (bits.seconds < left) {
        this.#restart = true;
        this.#run?.stop();
      }
    }
    if (this.#state.phase === 'found' && !this.#state.seeds.length && this.#state.partialSeeds.length) void this.#upgrade(finisher);
    return {
      ready,
      estimate: early ? bits.seconds : undefined,
      floorBedrock: finisher.floor !== undefined,
      biomes: finisher.biomes !== undefined,
      bedrock,
      structures: clues.map(({ set, x, z, manual }) => ({ set, x, z, ...(manual && { manual }) })),
    };
  }

  /** What can give the top 16 bits now. */
  #finisher(): Finisher {
    return { hashed: this.#hashed ?? undefined, floor: this.#floorBlocks(), biomes: this.#biomes.samples() };
  }

  /** Finishes partial seeds found earlier once something new can give their top 16 bits. */
  async #upgrade(finisher: Finisher) {
    const key = finisherKey(finisher);
    if (!canFinish(finisher) || this.#run || key === this.#finishedWith) return;
    this.#finishedWith = key;
    const seeds = await this.#finish(finisher, this.#state.partialSeeds.map(BigInt));
    if (seeds.length && this.#state.phase === 'found' && !this.#state.seeds.length) this.#update({ seeds: seeds.map(String), partialSeeds: [] });
  }

  /** Adds structures the user knows about, each at a block (x, z) anywhere in it, in the bot's dimension. */
  addStructures(structures: AddedStructure[]) {
    const dimension = String(this.#bot.game?.dimension ?? '');
    const known = new Set(this.#state.structures.map(({ set, x, z }) => `${set}${x},${z}`));
    for (const { set, x, z, middle } of structures) {
      if (!known.has(`${set}${Math.round(x)},${Math.round(z)}`)) this.#structures.add(set, dimension, x, z, middle);
    }
    this.#update(this.#progress());
  }

  removeStructure({ set, x, z }: { set: string; x: number; z: number }) {
    this.#structures.remove(set, x, z);
    this.#update(this.#progress());
  }

  /** Resolves once the clues are enough for a search. */
  #ready(): Promise<void> {
    return new Promise((resolve) => {
      const check = () => {
        if (this.#state.ready >= 1) resolve();
        return this.#state.ready >= 1;
      };
      if (!check()) this.#waiters.push(check);
    });
  }

  /**
   * Searches the seed with the clues seen so far and resolves with the full seeds found, or the low
   * 48 bits when nothing could finish them. With `wait`, first waits until the bot has seen enough.
   */
  find({ wait = true }: { wait?: boolean } = {}): Promise<string[]> {
    this.#finding ??= this.#find(wait).finally(() => (this.#finding = null));
    return this.#finding;
  }

  async #find(wait: boolean): Promise<string[]> {
    if (wait) await this.#ready();
    if (this.#state.ready < 1 && this.#state.estimate === undefined) throw new Error('The bot has not seen enough of the world yet.');
    const started = Date.now();
    this.#stopped = false;
    this.#update({ phase: 'searching', progress: 0, searchStructures: undefined, seeds: [], partialSeeds: [] });
    const finisher = this.#finisher();
    this.#finishedWith = finisherKey(finisher);
    try {
      const found = this.#bedrockBits() >= BEDROCK_BITS ? await this.#searchBedrock(finisher) : await this.#searchStructures(finisher);
      const seeds = found.seeds.map(String);
      this.#update({
        phase: seeds.length || found.partial.length ? 'found' : 'notFound',
        progress: 1,
        seeds,
        partialSeeds: seeds.length ? [] : found.partial.map(String),
        seconds: (Date.now() - started) / 1000,
      });
      return seeds.length ? seeds : this.#state.partialSeeds;
    } catch (error) {
      this.#update({ phase: 'notFound', progress: 0 });
      throw error;
    }
  }

  async #searchBedrock(finisher: Finisher): Promise<Found> {
    const lows = (await this.#search({ kind: 'bedrock', blocks: this.#blocks.subarray(0, this.#count * 4) }, 0, 1)).map((c) => c.low);
    return { seeds: await this.#finish(finisher, lows), partial: lows };
  }

  /**
   * Searches sets of clues (see clueSets), scoring what each finds on every clue, and checks the top
   * bits of the best low parts after each, until one gives a full seed. From the start again when
   * #restart is set.
   */
  async #searchStructures(finisher: Finisher): Promise<Found> {
    try {
      for (;;) {
        this.#restart = false;
        const clues = this.#structures.clues();
        this.#searchKey = clueKey(clues);
        this.#searchStarted = Date.now();
        this.#update({ progress: 0, searchStructures: clues.length });
        const sets = clueSets(clues, { hashed: canFinish(finisher), gpu: this.#gpu });
        const found = new Map<bigint, Candidate>();
        const checked = new Set<bigint>();
        /** Most information a checked (rejected) low part explained: low parts explaining less are chance matches too. */
        let rejected = 0;
        for (const [i, set] of sets.entries()) {
          for (const candidate of await this.#search({ kind: 'structures', clues: set, all: clues }, i / sets.length, 1 / sets.length)) found.set(candidate.low, candidate);
          if (this.#stopped || this.#restart) break;
          // Best first: a set's chance matches explain little beyond the set itself, the seed nearly
          // everything. The last set checks the best ones anyway, in case many structures are wrong.
          const last = i === sets.length - 1;
          const ranked = [...found.values()].filter((c) => !checked.has(c.low)).sort((a, b) => b.bits - a.bits);
          const most = ranked[0]?.bits ?? 0;
          const top = ranked.filter((c) => last || (c.bits >= SURE_BITS && c.bits >= rejected && c.bits > most - TWIN_BITS)).slice(0, MAX_FINISH);
          top.forEach((c) => checked.add(c.low));
          rejected = Math.max(rejected, ...top.map((c) => c.bits));
          const seeds = await this.#finish(finisher, top.map((c) => c.low));
          if (seeds.length) return { seeds, partial: [] };
          const best = ranked[0];
          // Every set holds the first one's seeds that explain all clues: later sets cannot do better.
          // Without a finisher, low bits that explain this much are the answer.
          if (best && (best.hits === clues.length || (!canFinish(finisher) && best.bits >= UNIQUE_BITS))) break;
        }
        if (!this.#stopped && !this.#restart) {
          // Two wrong structures can leave too little to rank the seed above chance matches: check
          // every low part that explains all but two, best first.
          const rest = [...found.values()].filter((c) => !checked.has(c.low) && c.hits >= clues.length - 2).sort((a, b) => b.bits - a.bits);
          const seeds = await this.#finish(finisher, rest.map((c) => c.low));
          if (seeds.length) return { seeds, partial: [] };
        }
        if (this.#stopped || !this.#restart) {
          // Low parts the hash, bedrock or biomes rejected are only shown when they explain every
          // structure (the server may have custom terrain); else some structure is wrong.
          const all = [...found.values()];
          const most = Math.max(0, ...all.map((c) => c.bits));
          const best = all.filter((c) => c.bits >= most - 1e-6 && (!canFinish(finisher) || c.hits === clues.length));
          return { seeds: [], partial: best.length <= MAX_PARTIAL ? best.map((c) => c.low) : [] };
        }
      }
    } finally {
      this.#searchKey = null;
    }
  }

  async #search(input: SearchInput, from: number, share: number): Promise<Candidate[]> {
    const run = crack(input, (progress) => this.#update({ progress: from + progress * share }, false), this.#gpu ? this.#gpuRunner : undefined);
    this.#run = run;
    try {
      return await run.result;
    } finally {
      this.#run = null;
    }
  }

  /** Full seeds of these low parts (none without a finisher). */
  async #finish(finisher: Finisher, lows: bigint[]): Promise<bigint[]> {
    if (!canFinish(finisher) || !lows.length || this.#stopped) return [];
    const run = finish(finisher, lows, (left) => this.#update({ candidates: left || undefined }, false));
    this.#run = run;
    this.#update({ candidates: lows.length });
    try {
      return await run.result;
    } finally {
      this.#run = null;
      this.#update({ candidates: undefined });
    }
  }

  stop() {
    this.#stopped = true;
    this.#run?.stop();
  }

  dispose() {
    this.stop();
    clearTimeout(this.#timer);
    this.#dispose.forEach((dispose) => dispose());
  }
}

interface Found {
  seeds: bigint[];
  partial: bigint[];
}

/** What a finisher can tell: partial seeds are checked again when it changes. */
function finisherKey({ hashed, floor, biomes }: Finisher) {
  return `${hashed}|${floor?.length}|${biomes?.names}`;
}

/** What a structure search depends on: when it changes, the search may restart. */
function clueKey(clues: { set: string; chunks: [number, number][] }[]) {
  return clues.map(({ set, chunks }) => `${set}:${chunks.join(';')}`).join('|');
}

/** A protocol i64: a bigint, or [high, low] from the packet parsers. */
function toBigInt(value: unknown): bigint | null {
  if (typeof value === 'bigint') return BigInt.asIntN(64, value);
  if (Array.isArray(value) && value.length === 2) {
    return BigInt.asIntN(64, (BigInt(value[0]) << 32n) | BigInt(value[1] >>> 0));
  }
  if (typeof value === 'number') return BigInt(value);
  return null;
}
