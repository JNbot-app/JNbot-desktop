/**
 * Runs the Rust→WASM seed cracker (native/seedcracker) on a pool of threads, so the bot keeps
 * ticking and every core helps. Each thread builds the search once, then takes ranges of its units
 * until none are left, which gives progress and lets a search stop at once.
 *
 * Structure searches go to the GPU when there is one (gpuPage.ts, through the main process): one
 * thread then only builds the search for its low parts and scores the seeds the GPU finds.
 *
 * A search returns low 48 bits, each scored by how many of all the structures it explains; `finish`
 * then gives the full seeds of the best ones, from the hashed seed, overworld bedrock or biomes.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Worker } from 'worker_threads';
import { gpuJob, gpuSeeds, type GpuClue, type GpuJob } from './gpuJob';

/** Runs one range of a GPU job in the main process; with `null` it only says whether there is a GPU. */
export type GpuRunner = (job: (GpuJob & { lows: Uint32Array | number[] }) | null) => Promise<{ name?: string; seeds?: number[]; error?: string }>;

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
  /** Information in the clues, in bits, once the first thread has built the search. */
  bits: Promise<number>;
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
if (search) parentPort.postMessage({ units: search.units(), bits: search.bits() });
parentPort.on('message', ({ start, end, lows, score, verify }) => {
  if (lows) return parentPort.postMessage({ lows: search.lows() });
  if (verify) return parentPort.postMessage({ seeds: verify.flatMap((low) => full(BigInt(low)).map(String)) });
  const found = score ? score.map(BigInt) : search.search(start, end);
  parentPort.postMessage({ found: Array.from(found, (low) => [String(low), clues ? clues.hits(low) : 0, clues ? clues.explained(low) : 0]) });
});
`;

/** Threads to use: every core but one for the bot, at most 8. */
export const THREADS = Math.max(1, Math.min(8, os.cpus().length - 1));

export function crack(input: SearchInput, onProgress: (done: number) => void, gpu?: GpuRunner): CrackRun<Candidate[]> {
  if (!gpu || input.kind !== 'structures') return onThreads(input, onProgress);
  let run = onGpu(input, gpu, onProgress);
  let stopped = false;
  // A GPU that fails (lost device, closed window) leaves the search to the threads.
  const result = run.result.catch((error) => {
    if (stopped) return [];
    console.warn('Seed finder GPU search failed, using the CPU:', error);
    run = onThreads(input, onProgress);
    return run.result;
  });
  return { bits: run.bits, result, stop: () => ((stopped = true), run.stop()) };
}

/** Full seeds of these low 48 bits, checked on up to THREADS threads at once; resolves as soon as one has some. */
export function finish(finisher: Finisher, lows: bigint[], onChecked?: (left: number) => void): CrackRun<bigint[]> {
  const workerData = {
    glue: gluePath(),
    finish: { ...finisher, hashed: finisher.hashed?.toString(), floor: finisher.floor && shared(finisher.floor) },
  };
  // One low part at a time per thread, so a found seed or stop ends it at once.
  const workers = Array.from({ length: Math.min(THREADS, lows.length) }, () => new Worker(THREAD_CODE, { eval: true, workerData }));
  let stop = () => {};
  const result = new Promise<bigint[]>((resolve, reject) => {
    const seeds = new Set<string>();
    let next = 0;
    let left = lows.length;
    stop = () => {
      workers.forEach((w) => void w.terminate());
      resolve(Array.from(seeds, BigInt));
    };
    if (!left) stop();
    const give = (worker: Worker) => {
      if (next < lows.length) worker.postMessage({ verify: [String(lows[next++])] });
    };
    workers.forEach((worker) => {
      worker.on('message', (message: { seeds: string[] }) => {
        message.seeds.forEach((seed) => seeds.add(seed));
        onChecked?.(--left);
        if (!left || seeds.size) stop();
        else give(worker);
      });
      worker.on('error', (error) => {
        workers.forEach((w) => void w.terminate());
        reject(error);
      });
      give(worker);
    });
  });
  return { bits: Promise.resolve(0), result, stop: () => stop() };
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

/** Low parts with their scores, as the threads send them. */
function candidates(found: Found[], into: Map<string, Found>) {
  for (const entry of found) into.set(entry[0], entry);
}

function toCandidates(found: Map<string, Found>): Candidate[] {
  return Array.from(found.values(), ([low, hits, bits]) => ({ low: BigInt(low), hits, bits }));
}

/** (low, hits, bits) as the threads send them. */
type Found = [string, number, number];

/** Seconds of GPU work per range: long enough to keep it busy, short enough to stop quickly. */
const GPU_RANGE_SECONDS = 0.5;

function onGpu(input: Extract<SearchInput, { kind: 'structures' }>, gpu: GpuRunner, onProgress: (done: number) => void): CrackRun<Candidate[]> {
  const worker = new Worker(THREAD_CODE, { eval: true, workerData: threadData(input) });
  let stopped = false;
  let failed = (_error: Error) => {};
  const failure = new Promise<never>((_, reject) => (failed = reject));
  worker.on('error', (error) => failed(error));
  const reply = <T>(message?: object) =>
    Promise.race([
      new Promise<T>((resolve) => {
        worker.once('message', resolve);
        if (message) worker.postMessage(message);
      }),
      failure,
    ]);
  const ready = reply<{ bits: number }>();
  const result = (async (): Promise<Candidate[]> => {
    await ready;
    const { lows } = await reply<{ lows: Uint32Array }>({ lows: true });
    const job = gpuJob(input.clues);
    const found = new Map<string, Found>();
    const isScan = job.entry === 'main_scan';
    const maxBatch = isScan ? 64 : 1 << 16;
    let size = isScan ? 1 : 8192;
    let at = 0;
    while (at < lows.length && !stopped) {
      // Slice (not subarray) so Electron IPC only clones the batch instead of the entire buffer.
      const batch = lows.slice(at, at + size);
      at += batch.length;
      const started = Date.now();
      const range = await gpu({ ...job, lows: batch });
      if (range.error) throw new Error(range.error);
      const seeds = gpuSeeds(range.seeds ?? []);
      if (seeds.length) candidates((await reply<{ found: Found[] }>({ score: seeds.map(String) })).found, found);
      onProgress(at / lows.length);
      const seconds = Math.max(0.01, (Date.now() - started) / 1000);
      size = Math.max(1, Math.min(maxBatch, Math.round((batch.length * GPU_RANGE_SECONDS) / seconds)));
    }
    return toCandidates(found);
  })().finally(() => void worker.terminate());
  return { bits: ready.then(({ bits }) => bits), result, stop: () => void (stopped = true) };
}

function onThreads(input: SearchInput, onProgress: (done: number) => void): CrackRun<Candidate[]> {
  const workerData = threadData(input);
  const workers: Worker[] = [];
  const found = new Map<string, Found>();
  let units = 0;
  let step = 1;
  let next = 0;
  let done = 0;
  let stopped = false;
  let end = () => {};
  let reportBits = (_bits: number) => {};
  const bits = new Promise<number>((resolve) => (reportBits = resolve));

  const result = new Promise<Candidate[]>((resolve, reject) => {
    let running = THREADS;
    end = () => {
      stopped = true;
      workers.forEach((w) => void w.terminate());
      resolve(toCandidates(found));
    };
    const give = (worker: Worker) => {
      if (stopped || next >= units) {
        if (--running === 0) end();
        return;
      }
      const start = next;
      next = Math.min(units, next + step);
      worker.postMessage({ start, end: next });
    };
    for (let i = 0; i < THREADS; i++) {
      const worker = new Worker(THREAD_CODE, { eval: true, workerData });
      workers.push(worker);
      worker.on('message', (message: { units?: number; bits?: number; found?: Found[] }) => {
        if (message.units !== undefined && units === 0) {
          units = message.units;
          // Small ranges keep progress smooth and stopping quick.
          step = Math.max(1, Math.ceil(units / (THREADS * 256)));
          reportBits(message.bits ?? 0);
        }
        if (message.found) {
          candidates(message.found, found);
          // Nether bedrock leaves one seed: no need to search on.
          if (input.kind === 'bedrock' && found.size) {
            onProgress(1);
            end();
            return;
          }
          done += step;
          onProgress(Math.min(1, done / units));
        }
        give(worker);
      });
      worker.on('error', (error) => {
        stopped = true;
        workers.forEach((w) => void w.terminate());
        reject(error);
      });
    }
  });

  // Stopping keeps what was found so far.
  return { bits, result, stop: () => end() };
}
