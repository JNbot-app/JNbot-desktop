/**
 * Overworld biomes (1.18+) for the seed finder: they give the top 16 bits of the seed when a server
 * hides or fakes the hashed seed and flattens bedrock (native/seedcracker/src/biomes.rs).
 *
 * Each sample is the biome at the top of a column, high above the terrain, where it only depends
 * on the climate (no cave biomes): one per cell of 4×4 chunks, so samples are spread out.
 */
import type { BiomeSamples } from './cracker';

/** Blocks per side of a sampling cell. */
const CELL = 64;
const MAX_SAMPLES = 64;
/** Enough to pick one of 65,536 top parts, with a few samples to spare for painted areas. */
const MIN_SAMPLES = 20;
const MIN_BIOMES = 3;

type BiomeMap = Record<number, { name?: string } | undefined>;

export class BiomeClues {
  readonly #registry: { biomes?: BiomeMap };
  #biomes: BiomeMap | undefined;
  /** Cell → quart x, quart z and biome name. */
  readonly #samples = new Map<string, [number, number, string]>();

  constructor(registry: { biomes?: BiomeMap }) {
    this.#registry = registry;
    this.#biomes = registry.biomes;
  }

  /** Forgets the samples when the server sent another biome registry (a transfer). */
  refresh() {
    if (this.#registry.biomes === this.#biomes) return;
    this.#biomes = this.#registry.biomes;
    this.#samples.clear();
  }

  /** Samples an overworld chunk column; false when its cell has a sample already. */
  scan(cx: number, cz: number, column: any): boolean {
    this.refresh();
    const cell = `${Math.floor(cx / (CELL / 16))},${Math.floor(cz / (CELL / 16))}`;
    if (this.#samples.size >= MAX_SAMPLES || this.#samples.has(cell) || typeof column.getBiome !== 'function') return false;
    const top = (column.minY ?? 0) + (column.worldHeight ?? 256) - 1;
    const name = this.#biomes?.[column.getBiome({ x: 8, y: top, z: 8 })]?.name?.replace(/^minecraft:/, '');
    if (!name) return false;
    this.#samples.set(cell, [cx * 4 + 2, cz * 4 + 2, name]);
    return true;
  }

  /** The samples, once there are enough. */
  samples(): BiomeSamples | undefined {
    const samples = [...this.#samples.values()];
    if (samples.length < MIN_SAMPLES || new Set(samples.map((s) => s[2])).size < MIN_BIOMES) return undefined;
    return { quarts: Int32Array.from(samples.flatMap(([qx, qz]) => [qx, qz])), names: samples.map((s) => s[2]).join(',') };
  }
}
