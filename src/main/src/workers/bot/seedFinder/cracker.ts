/**
 * Runs the Rust→WASM seed cracker (native/seedcracker) on a pool of threads, so the bot keeps
 * ticking and every core helps. Each thread builds the search once, then takes ranges of its units
 * until none are left, which gives progress and lets a search stop at once.
 *
 * Structure searches also go to the GPU when there is one (gpuPage.ts, through the main process):
 * the GPU takes low parts from one end and the threads from the other, so both work until they meet.
 *
 * A search returns low 48 bits, each scored by how many of all the structures it explains; `finish`
 * then gives the full seeds of the best ones, from the hashed seed, overworld bedrock or biomes.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Worker } from 'worker_threads';
import { gpuJob, gpuSeeds, nextGpuJobId, type GpuClue, type GpuRequest } from './gpuJob';

/** Runs one range of a GPU job in the main process; with `null` it only says whether there is a GPU. */
export type GpuRunner = (
  job: GpuRequest | null,
) => Promise<{ name?: string; seeds?: number[]; hits?: number[]; overflow?: boolean; error?: string }>;

/** A structure search runs on some of the clues and scores what it finds on `all` of them. */
export type SearchInput = { kind: 'bedrock'; blocks: Int32Array } | { kind: 'structures'; clues: GpuClue[]; all: GpuClue[] };

/** What gives the top 16 bits of the seed. */
export interface Finisher {
  /** The server's hashed seed. */
  hashed?: bigint;
  /** Overworld bedrock floor blocks (x, y, z, isBedrock), for servers that hide or fake the hash. */
  floor?: Int32Array;
  /** Overworld biomes seen high above the terrain (1.18+): when the hash and bedrock are hidden or fake too. */
  biomes?: BiomeSamples;
}

export interface BiomeSamples {
  /** (qx, qz) pairs. */
  quarts: Int32Array;
  /** The biome at each, comma separated. */
  names: string;
}

export function canFinish({ hashed, floor, biomes }: Finisher) {
  return hashed !== undefined || floor !== undefined || biomes !== undefined;
}

/** Low 48 bits a search found, how many structures they explain and those structures' information in bits (0 for bedrock). */
export interface Candidate {
  low: bigint;
  hits: number;
  bits: number;
}

export interface CrackRun<T> {
  /** What was found (so far, when stopped). */
  result: Promise<T>;
  stop(): void;
}

/** The wasm-bindgen glue: next to the bundled main.worker.js, or the crate's pkg in development. */
function gluePath(): string {
  const candidates = [
    path.join(__dirname, 'seedcracker', 'seedcracker.js'),
    path.join(process.cwd(), 'native', 'seedcracker', 'pkg', 'seedcracker.js'),
  ];
  const found = candidates.find((file) => fs.existsSync(file));
  if (!found) throw new Error('The seed finder is not part of this build.');
  return found;
}

const THREAD_CODE = `
const { parentPort, workerData } = require('worker_threads');
const cracker = require(workerData.glue);
const { input, all, finish } = workerData;
const search = input?.kind === 'bedrock'
  ? new cracker.BedrockSearch(new Int32Array(input.blocks))
  : input && new cracker.StructureSearch(new Int32Array(input.placements), new Int32Array(input.chunks));
const clues = all && new cracker.Clues(new Int32Array(all.placements), new Int32Array(all.chunks));
const hashed = finish?.hashed === undefined ? undefined : BigInt(finish.hashed);
const floor = finish?.floor && new Int32Array(finish.floor);
const biomes = finish?.biomes && new cracker.BiomeCheck(new Int32Array(finish.biomes.quarts), finish.biomes.names);
const full = (low) => {
  const byHash = hashed === undefined ? [] : Array.from(cracker.matchHashedSeed(low, hashed));
  if (byHash.length) return byHash;
  const byFloor = !floor ? [] : Array.from(cracker.matchOverworldBedrock(low, floor));
  if (byFloor.length) return byFloor;
  return !biomes ? [] : Array.from(biomes.seeds(low));
};
const verifyBiomes = (entries) => {
  for (const [low, highs] of entries) {
    const matched = Array.from(biomes.verify(BigInt(low), Uint32Array.from(highs)), String);
    if (matched.length) return matched;
  }
  return [];
};
const scored = (lows) => Array.from(lows, (low) => [String(low), clues ? clues.hits(low) : 0, clues ? clues.explained(low) : 0]);
const answer = (message) => {
  if (message.info) return { units: search.units(), bits: search.bits() };
  if (message.lows) return { lows: search.lows() };
  if (message.biomePlan) return { plan: biomes ? biomes.gpuPlan() : new Uint32Array(0) };
  if (message.verifyBiomes) return { seeds: verifyBiomes(message.verifyBiomes) };
  if (message.verify) return { seeds: message.verify.flatMap((low) => full(BigInt(low)).map(String)) };
  return { found: scored(message.score ? message.score.map(BigInt) : search.search(message.start, message.end)) };
};
parentPort.on('message', (message) => parentPort.postMessage({ id: message.id, ...answer(message) }));
`;

/** Threads to use: every core but one for the bot, at most 8. */
export const THREADS = Math.max(1, Math.min(8, os.cpus().length - 1));

/** Rejects what a thread was still doing when it was stopped. */
class Stopped extends Error {}

/** One WASM thread, answering each message in turn. */
class Thread {
  readonly #worker: Worker;
  readonly #pending = new Map<number, { resolve: (message: any) => void; reject: (error: Error) => void }>();
  #next = 0;
  #failure: Error | null = null;

  constructor(workerData: object) {
    this.#worker = new Worker(THREAD_CODE, { eval: true, workerData });
    this.#worker.on('message', ({ id, ...message }) => {
      this.#pending.get(id)?.resolve(message);
      this.#pending.delete(id);
    });
    this.#worker.on('error', (error) => this.#fail(error));
  }

  call<T>(message: object): Promise<T> {
    if (this.#failure) return Promise.reject(this.#failure);
    const id = this.#next++;
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ id, ...message });
    });
  }

  #fail(error: Error) {
    this.#failure ??= error;
    this.#pending.forEach(({ reject }) => reject(error));
    this.#pending.clear();
  }

  terminate() {
    this.#fail(new Stopped());
    void this.#worker.terminate();
  }
}

/** Runs `work` on threads until it ends or `stop` is called; stopping keeps what it gave so far. */
function onPool<T>(threads: Thread[], work: (stopped: () => boolean) => Promise<void>, sofar: () => T): CrackRun<T> {
  let stopped = false;
  const stop = () => {
    stopped = true;
    threads.forEach((thread) => thread.terminate());
  };
  const result = work(() => stopped)
    .then(sofar, (error) => {
      if (error instanceof Stopped) return sofar();
      throw error;
    })
    .finally(stop);
  return { result, stop };
}

export function crack(input: SearchInput, onProgress: (done: number) => void, gpu?: GpuRunner): CrackRun<Candidate[]> {
  if (!gpu || input.kind !== 'structures') return onThreads(input, onProgress);
  let run = onGpu(input, gpu, onProgress);
  let stopped = false;
  // A GPU that fails (lost device, closed window) on a search the threads cannot share leaves it to them.
  const result = run.result.catch((error) => {
    if (stopped) return [];
    console.warn('Seed finder GPU search failed, using the CPU:', error);
    run = onThreads(input, onProgress);
    return run.result;
  });
  return { result, stop: () => ((stopped = true), run.stop()) };
}

/** Full seeds of these low 48 bits, checked on the GPU (for biomes) or on up to THREADS threads; resolves as soon as one has some. */
export function finish(finisher: Finisher, lows: bigint[], onChecked?: (left: number) => void, gpu?: GpuRunner): CrackRun<bigint[]> {
  if (!gpu || finisher.biomes === undefined || !lows.length) return finishOnThreads(finisher, lows, onChecked);
  let stopped = false;
  let current: CrackRun<bigint[]> | null = null;
  const result = (async (): Promise<bigint[]> => {
    // The hash and overworld bedrock are quick: they go first, and the biomes only when they are hidden or fake.
    if (finisher.hashed !== undefined || finisher.floor !== undefined) {
      current = finishOnThreads({ hashed: finisher.hashed, floor: finisher.floor }, lows);
      const fast = await current.result;
      if (fast.length || stopped) return fast;
    }
    const gpuRun = finishBiomesOnGpu(finisher.biomes!, lows, gpu, onChecked);
    current = gpuRun;
    try {
      return await gpuRun.result;
    } catch (error) {
      if (stopped) return [];
      console.warn('Seed finder GPU biome check failed, using the CPU:', error);
      current = finishOnThreads({ biomes: finisher.biomes }, lows.slice(gpuRun.done()), onChecked);
      return await current.result;
    }
  })();
  return {
    result,
    stop: () => {
      stopped = true;
      current?.stop();
    },
  };
}

function finishBiomesOnGpu(biomes: BiomeSamples, lows: bigint[], gpu: GpuRunner, onChecked?: (left: number) => void): CrackRun<bigint[]> & { done(): number } {
  const workerData = { glue: gluePath(), finish: { biomes } };
  const threads = [new Thread(workerData)];
  let verified = 0;
  let matched: string[] = [];
  const checked = (count: number) => {
    verified += count;
    onChecked?.(lows.length - verified);
  };
  // Many GPU hits (a loose biome set) are verified on several threads.
  const verifyBatch = async (entries: [string, number[]][], hits: number): Promise<string[]> => {
    const need = hits > 256 ? Math.min(THREADS, entries.length) : 1;
    while (threads.length < need) threads.push(new Thread(workerData));
    const buckets: [string, number[]][][] = Array.from({ length: need }, () => []);
    entries.forEach((entry, i) => buckets[i % need].push(entry));
    const results = await Promise.all(buckets.map((bucket, i) => threads[i].call<{ seeds: string[] }>({ verifyBiomes: bucket })));
    return results.find((r) => r.seeds.length)?.seeds ?? [];
  };

  const run = onPool(
    threads,
    async (stopped) => {
      const { plan } = await threads[0].call<{ plan: Uint32Array }>({ biomePlan: true });
      if (!plan.length || plan[0] === 0) throw new Error('No GPU biome pre-filter stages.');
      const id = nextGpuJobId();
      const maxBatch = 512;
      let size = Math.min(32, lows.length);
      let at = 0;
      // The threads verify one batch while the GPU pre-filters the next.
      let pending: { promise: Promise<string[]>; count: number } | null = null;
      const drain = async () => {
        if (!pending) return;
        const { promise, count } = pending;
        pending = null;
        matched = await promise;
        checked(count);
      };
      while (at < lows.length && !stopped() && !matched.length) {
        const batch = lows.slice(at, at + size);
        const packed = new Uint32Array(batch.length * 2);
        batch.forEach((low, i) => {
          packed[2 * i] = Number(low & 0xffffffffn);
          packed[2 * i + 1] = Number((low >> 32n) & 0xffffn);
        });
        const started = Date.now();
        const range = await gpu({ kind: 'biomes', id, plan, lows: packed });
        if (range.error) throw new Error(range.error);
        if (range.overflow && batch.length > 1) {
          size = Math.max(1, batch.length >> 1);
          continue;
        }
        await drain();
        if (matched.length || stopped()) return;
        at += batch.length;
        if (range.overflow) {
          // Too many hits for one low part: the threads check it the slow way.
          pending = { count: 1, promise: threads[0].call<{ seeds: string[] }>({ verify: [String(batch[0])] }).then((r) => r.seeds) };
        } else if (range.hits?.length) {
          const byLow = new Map<number, number[]>();
          for (const hit of range.hits) {
            const list = byLow.get(hit >>> 16) ?? [];
            list.push(hit & 0xffff);
            byLow.set(hit >>> 16, list);
          }
          const entries = [...byLow.entries()].sort((a, b) => a[0] - b[0]).map(([i, highs]): [string, number[]] => [String(batch[i]), highs]);
          pending = { count: batch.length, promise: verifyBatch(entries, range.hits.length) };
        } else {
          checked(batch.length);
        }
        const seconds = Math.max(0.01, (Date.now() - started) / 1000);
        size = Math.max(1, Math.min(maxBatch, Math.round((batch.length * GPU_RANGE_SECONDS) / seconds)));
      }
      await drain();
    },
    () => matched.map(BigInt),
  );
  return { ...run, done: () => verified };
}

/** One low part at a time per thread, so a found seed or stop ends it at once. */
function finishOnThreads(finisher: Finisher, lows: bigint[], onChecked?: (left: number) => void): CrackRun<bigint[]> {
  const workerData = {
    glue: gluePath(),
    finish: { ...finisher, hashed: finisher.hashed?.toString(), floor: finisher.floor && shared(finisher.floor) },
  };
  const threads = Array.from({ length: Math.min(THREADS, lows.length) }, () => new Thread(workerData));
  const seeds = new Set<string>();
  let next = 0;
  let left = lows.length;
  return onPool(
    threads,
    (stopped) =>
      Promise.all(
        threads.map(async (thread) => {
          while (!stopped() && !seeds.size && next < lows.length) {
            const { seeds: found } = await thread.call<{ seeds: string[] }>({ verify: [String(lows[next++])] });
            found.forEach((seed) => seeds.add(seed));
            onChecked?.(--left);
          }
          // A found seed ends the others' checks too.
          if (seeds.size) threads.forEach((other) => other.terminate());
        }),
      ).then(() => {}),
    () => Array.from(seeds, BigInt),
  );
}

/** One shared copy of the clues for every thread. */
function shared(array: Int32Array) {
  const copy = new Int32Array(new SharedArrayBuffer(array.byteLength));
  copy.set(array);
  return copy;
}

function packClues(clues: GpuClue[]) {
  return {
    placements: shared(Int32Array.from(clues.flatMap(({ placement: p }) => [p.spacing, p.separation, p.salt, p.triangular ? 1 : 0]))),
    chunks: shared(Int32Array.from(clues.flatMap((clue) => [clue.chunks.length, ...clue.chunks.flat()]))),
  };
}

function threadData(input: SearchInput) {
  return input.kind === 'bedrock'
    ? { glue: gluePath(), input: { kind: 'bedrock', blocks: shared(input.blocks) } }
    : { glue: gluePath(), input: { kind: 'structures', ...packClues(input.clues) }, all: packClues(input.all) };
}

/** (low, hits, bits) as the threads send them. */
type Found = [string, number, number];

/** Low parts with their scores, as the threads send them. */
function candidates(found: Found[], into: Map<string, Found>) {
  for (const entry of found) into.set(entry[0], entry);
}

function toCandidates(found: Map<string, Found>): Candidate[] {
  return Array.from(found.values(), ([low, hits, bits]) => ({ low: BigInt(low), hits, bits }));
}

/** Seconds of GPU work per range: long enough to keep it busy, short enough to stop quickly. */
const GPU_RANGE_SECONDS = 0.5;

function onThreads(input: SearchInput, onProgress: (done: number) => void): CrackRun<Candidate[]> {
  const threads = Array.from({ length: THREADS }, () => new Thread(threadData(input)));
  const found = new Map<string, Found>();
  return onPool(
    threads,
    async (stopped) => {
      const { units } = await threads[0].call<{ units: number }>({ info: true });
      // Small ranges keep progress smooth and stopping quick.
      const step = Math.max(1, Math.ceil(units / (THREADS * 256)));
      let next = 0;
      let done = 0;
      await Promise.all(
        threads.map(async (thread) => {
          while (!stopped() && next < units) {
            const start = next;
            next = Math.min(units, next + step);
            const end = next;
            candidates((await thread.call<{ found: Found[] }>({ start, end })).found, found);
            done += end - start;
            // Nether bedrock leaves one seed: no need to search on.
            if (input.kind === 'bedrock' && found.size) done = units;
            onProgress(Math.min(1, done / units));
            if (done >= units) next = units;
          }
        }),
      );
    },
    () => toCandidates(found),
  );
}

/**
 * The GPU takes ranges of low parts from the front, the threads single low parts from the back,
 * until they meet. A GPU that fails leaves the rest to the threads; only a full scan (no B-space
 * plan, whose thread units are not low parts) needs the GPU and falls back as a whole.
 */
function onGpu(input: Extract<SearchInput, { kind: 'structures' }>, gpu: GpuRunner, onProgress: (done: number) => void): CrackRun<Candidate[]> {
  const threads = Array.from({ length: THREADS }, () => new Thread(threadData(input)));
  const found = new Map<string, Found>();
  return onPool(
    threads,
    async (stopped) => {
      const { lows } = await threads[0].call<{ lows: Uint32Array }>({ lows: true });
      const job = gpuJob(input.clues);
      const isScan = job.entry === 'main_scan';
      let [front, back, done] = [0, lows.length, 0];
      const progress = (count: number) => {
        done += count;
        onProgress(Math.min(1, done / lows.length));
      };
      const gpuSide = async () => {
        const maxBatch = isScan ? 64 : 1 << 16;
        let size = isScan ? 1 : 256;
        while (!stopped() && front < back) {
          const start = front;
          front = Math.min(back, front + size);
          // Slice (not subarray) so Electron IPC only clones the batch instead of the entire buffer.
          const batch = lows.slice(start, front);
          const started = Date.now();
          const range: Awaited<ReturnType<GpuRunner>> = await gpu({ ...job, lows: batch }).catch((error) => ({ error: String(error) }));
          if (range.error) {
            if (isScan) throw new Error(range.error);
            console.warn('Seed finder GPU search failed, the threads go on:', range.error);
            front = start;
            return;
          }
          const seeds = gpuSeeds(range.seeds ?? []);
          if (seeds.length) candidates((await threads[0].call<{ found: Found[] }>({ score: seeds.map(String) })).found, found);
          progress(batch.length);
          const seconds = Math.max(0.01, (Date.now() - started) / 1000);
          size = Math.max(1, Math.min(maxBatch, Math.round((batch.length * GPU_RANGE_SECONDS) / seconds)));
        }
      };
      const threadSide = async (thread: Thread) => {
        while (!isScan && !stopped() && front < back) {
          const start = --back;
          candidates((await thread.call<{ found: Found[] }>({ start, end: start + 1 })).found, found);
          progress(1);
        }
      };
      await Promise.all([gpuSide(), ...threads.map(threadSide)]);
      // What a failed GPU left.
      await Promise.all(threads.map(threadSide));
    },
    () => toCandidates(found),
  );
}
