/** A structure the seed finder uses, at the block (x, z) of its middle. */
export interface SeedStructure {
  set: string;
  x: number;
  z: number;
  /** Added by the user instead of seen by the bot. */
  manual?: boolean;
}

/** Live state of a bot's seed finder, published on the `seed-finder` bot topic. */
export interface SeedFinderState {
  /** `idle`: not started, so it reads nothing. */
  phase: 'idle' | 'collecting' | 'searching' | 'found' | 'notFound';
  /** Whether the server sent the hashed seed (1.15+), which gives the top 16 bits. */
  hashedSeed: boolean;
  /** Whether the bot read enough overworld bedrock floor to give the top 16 bits without the hash. */
  floorBedrock: boolean;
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
  seeds: string[];
  /** Low 48 bits only, when neither the hashed seed nor overworld bedrock could finish them. */
  partialSeeds: string[];
  seconds?: number;
}

export const SEED_FINDER_TOPIC = 'seed-finder';

export const IDLE_SEED_FINDER: SeedFinderState = {
  phase: 'idle',
  hashedSeed: false,
  floorBedrock: false,
  bedrock: false,
  ready: 0,
  structures: [],
  sets: [],
  progress: 0,
  seeds: [],
  partialSeeds: [],
};
