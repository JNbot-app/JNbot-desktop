/** A structure the seed finder uses, at the block (x, z) of its middle. */
export interface SeedStructure {
  set: string;
  x: number;
  z: number;
  /** Added by the user instead of seen by the bot. */
  manual?: boolean;
}

/** A structure the user adds, at a block anywhere in it, or at its middle as the finder lists it (a pasted list). */
export interface AddedStructure {
  set: string;
  x: number;
  z: number;
  middle?: boolean;
}

/** Live state of a bot's seed finder, published on the `seed-finder` bot topic. */
export interface SeedFinderState {
  /** `idle`: not started, so it reads nothing. */
  phase: 'idle' | 'collecting' | 'searching' | 'found' | 'notFound';
  /** Whether the server sent the hashed seed (1.15+), which gives the top 16 bits. */
  hashedSeed: boolean;
  /** Whether the bot read enough overworld bedrock floor to give the top 16 bits without the hash. */
  floorBedrock: boolean;
  /** Whether the bot read enough overworld surface biomes (1.18+) to give the top 16 bits without hash or bedrock. */
  biomes: boolean;
  /** Whether the bot read enough nether bedrock for a quick search without structures (1.18+). */
  bedrock: boolean;
  /** 0-1: how close the clues seen so far are to a quick search. */
  ready: number;
  /** Seconds a search would take now, when it can start before `ready` (a long one). */
  estimate?: number;
  /** Structures found or added, in the dimension the bot is in. */
  structures: SeedStructure[];
  /** Structure sets that can be added by hand in this version. */
  sets: string[];
  /** 0-1 while searching. */
  progress: number;
  /** Structures the running search uses: it restarts when new ones make it faster. */
  searchStructures?: number;
  /** Candidate seeds (low 48 bits) whose top bits are being checked, left to check. */
  candidates?: number;
  seeds: string[];
  /** Low 48 bits only, when neither the hashed seed nor overworld bedrock could finish them. */
  partialSeeds: string[];
  seconds?: number;
}

export const SEED_FINDER_TOPIC = 'seed-finder';

/** "Pillager outpost" for pillager_outpost. */
export const structureName = (set: string) => set[0].toUpperCase() + set.slice(1).replaceAll('_', ' ');

/**
 * Reads pasted structures, one per line: a name and its block x and z ("Village -5247, 95448",
 * as the seed finder lists them), or x y z. Returns the lines it could not read too.
 */
export function parseStructures(text: string, sets: string[]): { structures: AddedStructure[]; unread: string[] } {
  const structures: AddedStructure[] = [];
  const unread: string[] = [];
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const numbers = line.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
    const name = line.replace(/^minecraft:/i, '').match(/^[a-z_ ]+/i)?.[0].trim().toLowerCase().replaceAll(' ', '_');
    const set = name && sets.find((s) => s === name || s === name.replace(/s$/, '') || `${s}s` === name);
    if (!set || numbers.length < 2 || numbers.length > 3) unread.push(line);
    else structures.push({ set, x: Math.round(numbers[0]), z: Math.round(numbers.at(-1)!), middle: true });
  }
  return { structures, unread };
}

export const IDLE_SEED_FINDER: SeedFinderState = {
  phase: 'idle',
  hashedSeed: false,
  floorBedrock: false,
  biomes: false,
  bedrock: false,
  ready: 0,
  structures: [],
  sets: [],
  progress: 0,
  seeds: [],
  partialSeeds: [],
};
