/**
 * Runs the Rust→WASM seed cracker (native/seedcracker) on a pool of threads, so the bot keeps
 * ticking and every core helps. Each thread builds the search once, then takes ranges of its units
 * until none are left, which gives progress and lets a search stop at once.
 *
 * Structure searches go to the GPU when there is one (gpuPage.ts, through the main process): one
 * thread then only builds the search for its low parts and finishes the seeds the GPU finds.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Worker } from 'worker_threads';
import { gpuJob, gpuSeeds, type GpuClue, type GpuJob } from './gpuJob';

/** Runs one range of a GPU job in the main process; with `null` it only says whether there is a GPU. */
export type GpuRunner = (job: (GpuJob & { lows: number[] }) | null) => Promise<{ name?: string; seeds?: number[]; error?: string }>;

export type SearchInput = ({ kind: 'bedrock'; blocks: Int32Array } | { kind: 'structures'; clues: GpuClue[] }) & {
  /** The server's hashed seed: the threads then return full seeds instead of the low 48 bits. */
  hashed?: bigint;
  /**
   * Overworld bedrock floor blocks (x, y, z, isBedrock): give the full seeds when the server hides
   * the hash or sends a fake one.
   */
  floor?: Int32Array;
};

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
const input = workerData.input;
const search = input.kind === 'bedrock'
  ? new cracker.BedrockSearch(new Int32Array(input.blocks))
  : new cracker.StructureSearch(new Int32Array(input.placements), new Int32Array(input.chunks));
const hashed = workerData.hashed === undefined ? undefined : BigInt(workerData.hashed);
const floor = input.floor && new Int32Array(input.floor);
const full = (low) => {
  const byHash = hashed === undefined ? [] : Array.from(cracker.matchHashedSeed(low, hashed));
  return byHash.length || !floor ? byHash : Array.from(cracker.matchOverworldBedrock(low, floor));
};
parentPort.postMessage({ units: search.units(), bits: search.bits() });
parentPort.on('message', ({ start, end, lows, finish }) => {
  if (lows) return parentPort.postMessage({ lows: Array.from(search.lows()) });
  const seeds = [];
  const partial = [];
  for (const low of finish ? finish.map(BigInt) : search.search(start, end)) {
    const found = full(low);
    if (found.length) seeds.push(...found.map(String));
    else partial.push(String(low));
  }
  parentPort.postMessage({ seeds, partial });
});
`;

export interface CrackResult {
  /** Full seeds, from the hash or the overworld bedrock. */
  seeds: bigint[];
  /** Low 48 bits that neither could finish (no hash, or a fake one): each stands for 65536 seeds. */
  partial: bigint[];
}

export interface CrackRun {
  /** Information in the clues, in bits, once the first thread has built the search. */
  bits: Promise<number>;
  /** What was found (so far, when stopped). */
  result: Promise<CrackResult>;
  stop(): void;
}

export function crack(input: SearchInput, onProgress: (done: number) => void, gpu?: GpuRunner): CrackRun {
  if (!gpu || input.kind !== 'structures') return onThreads(input, onProgress);
  let run = onGpu(input, gpu, onProgress);
  let stopped = false;
  // A GPU that fails (lost device, closed window) leaves the search to the threads.
  const result = run.result.catch((error) => {
    if (stopped) return { seeds: [], partial: [] };
    console.warn('Seed finder GPU search failed, using the CPU:', error);
    run = onThreads(input, onProgress);
    return run.result;
  });
  return { bits: run.bits, result, stop: () => ((stopped = true), run.stop()) };
}

/** One shared copy of the clues for every thread. */
function shared(array: Int32Array) {
  const copy = new Int32Array(new SharedArrayBuffer(array.byteLength));
  copy.set(array);
  return copy;
}

function threadData(input: SearchInput) {
  const data =
    input.kind === 'bedrock'
      ? { kind: 'bedrock', blocks: shared(input.blocks) }
      : {
          kind: 'structures',
          placements: shared(Int32Array.from(input.clues.flatMap(({ placement: p }) => [p.spacing, p.separation, p.salt, p.triangular ? 1 : 0]))),
          chunks: shared(Int32Array.from(input.clues.flatMap((clue) => [clue.chunks.length, ...clue.chunks.flat()]))),
        };
  return { glue: gluePath(), input: { ...data, floor: input.floor && shared(input.floor) }, hashed: input.hashed?.toString() };
}

/** Seconds of GPU work per range: long enough to keep it busy, short enough to stop quickly. */
const GPU_RANGE_SECONDS = 0.5;

function onGpu(input: Extract<SearchInput, { kind: 'structures' }>, gpu: GpuRunner, onProgress: (done: number) => void): CrackRun {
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
  const result = (async (): Promise<CrackResult> => {
    await ready;
    const { lows } = await reply<{ lows: number[] }>({ lows: true });
    const job = gpuJob(input.clues);
    const seeds = new Set<string>();
    const partial = new Set<string>();
    const isScan = job.entry === 'main_scan';
    const maxBatch = isScan ? 64 : 1 << 16;
    let size = isScan ? 1 : 2048;
    let at = 0;
    while (at < lows.length && !stopped) {
      const batch = lows.slice(at, at + size);
      at += batch.length;
      const started = Date.now();
      const range = await gpu({ ...job, lows: batch });
      if (range.error) throw new Error(range.error);
      const found = gpuSeeds(range.seeds ?? []);
      if (found.length) {
        const full = await reply<{ seeds: string[]; partial: string[] }>({ finish: found.map(String) });
        full.seeds.forEach((seed) => seeds.add(seed));
        full.partial.forEach((low) => partial.add(low));
      }
      onProgress(at / lows.length);
      const seconds = Math.max(0.01, (Date.now() - started) / 1000);
      size = Math.max(1, Math.min(maxBatch, Math.round((batch.length * GPU_RANGE_SECONDS) / seconds)));
    }
    return { seeds: Array.from(seeds, BigInt), partial: Array.from(partial, BigInt) };
  })().finally(() => void worker.terminate());
  return { bits: ready.then(({ bits }) => bits), result, stop: () => void (stopped = true) };
}

function onThreads(input: SearchInput, onProgress: (done: number) => void): CrackRun {
  const threads = Math.max(1, Math.min(8, os.cpus().length - 1));
  const workerData = threadData(input);
  const workers: Worker[] = [];
  const seeds = new Set<string>();
  const partial = new Set<string>();
  let units = 0;
  let step = 1;
  let next = 0;
  let done = 0;
  let stopped = false;
  let finish = () => {};
  let reportBits = (_bits: number) => {};
  const bits = new Promise<number>((resolve) => (reportBits = resolve));

  const result = new Promise<CrackResult>((resolve, reject) => {
    let running = threads;
    finish = () => {
      stopped = true;
      workers.forEach((w) => void w.terminate());
      resolve({ seeds: Array.from(seeds, BigInt), partial: Array.from(partial, BigInt) });
    };
    const give = (worker: Worker) => {
      if (stopped || next >= units) {
        if (--running === 0) finish();
        return;
      }
      const start = next;
      next = Math.min(units, next + step);
      worker.postMessage({ start, end: next });
    };
    for (let i = 0; i < threads; i++) {
      const worker = new Worker(THREAD_CODE, { eval: true, workerData });
      workers.push(worker);
      worker.on('message', (message: { units?: number; bits?: number; seeds?: string[]; partial?: string[] }) => {
        if (message.units !== undefined && units === 0) {
          units = message.units;
          // Small ranges keep progress smooth and stopping quick.
          step = Math.max(1, Math.ceil(units / (threads * 256)));
          reportBits(message.bits ?? 0);
        }
        if (message.seeds) {
          message.seeds.forEach((seed) => seeds.add(seed));
          message.partial?.forEach((low) => partial.add(low));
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
  return { bits, result, stop: () => finish() };
}
