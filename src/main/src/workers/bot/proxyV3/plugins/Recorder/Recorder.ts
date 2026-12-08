/**
 * Records the live packet stream (both directions) to disk.
 *
 * This taps the {@link PacketPipeline} instead of a mineflayer bot mirror, so
 * there is no second parser and no world-state dependency. The
 * on-disk format is gzipped {@link RecordingPacket} NDJSON + a JSON header,
 * where most packets carry their raw bytes (`r`) instead of params; `Recordings`
 * decodes them when the recording is read. Files land in
 * `workerData.paths.recordings` so the main-process Recordings store reads them.
 */
import fs from 'fs';
import path from 'path';
import { workerData } from 'worker_threads';
import zlib from 'zlib';

import type {
  PacketContext,
  PacketHandler,
  PacketPipeline,
} from '../../PacketPipeline';
import {
  ANY_PACKET
} from '../../PacketPipeline';
import type {
  RecordingHeader,
  RecordingPacket,
} from '../../../../../../../common/types/proxyApi';

export const RECORDINGS_PATH: string =
  workerData?.paths?.recordings ?? path.resolve(process.cwd(), 'recordings');

export const RECORDER_VERSION = '2.1.0';

export interface DebugCaptureOptions {
  pipeline: PacketPipeline;
  mcVersion: string;
  /** full path without extension; auto-generated under RECORDINGS_PATH if omitted */
  fileName?: string;
  ignorePackets?: string[];
  /**
   * When set, parsed packets whose raw body exceeds this many bytes are stored
   * as a `{ __truncated, bytes }` placeholder instead of their full data, so a
   * debug recording of e.g. chunk packets stays small. 0/undefined keeps full
   * data.
   */
  maxPacketBytes?: number;
  /** Limit on the compressed file size. */
  maxDiskBytes: number;
  onLimit?: () => void;
  onFailure?: (error: Error) => void;
}

/** A line as written: raw packets have `r` and no `p` yet. */
type StoredPacket = Omit<RecordingPacket, 'p'> & { p?: RecordingPacket['p'] };

/** `JSON.stringify` replacer that survives values it normally throws on. */
function jsonSafeReplacer(_key: string, value: unknown): unknown {
  // Minecraft 64-bit fields are decoded as BigInt, which JSON.stringify throws on.
  if (typeof value === 'bigint') return value.toString();
  return value;
}

export class DebugCapture {
  /** absolute path without extension */
  readonly fileName: string;
  /** stable id == base filename */
  readonly id: string;
  readonly timestamp = Date.now();

  stream: zlib.Gzip | null = null;
  packetCount = 0;

  #pipeline: PacketPipeline;
  #mcVersion: string;
  #ignore: Set<string>;
  #maxPacketBytes: number;
  #maxDiskBytes: number;
  #writtenBytes = 0;
  #onLimit?: () => void;
  #onFailure?: (error: Error) => void;
  #handler: PacketHandler | null = null;
  #flushTimer: NodeJS.Timeout | null = null;
  #unflushed = false;
  #start = 0;

  constructor(options: DebugCaptureOptions) {
    this.#pipeline = options.pipeline;
    this.#mcVersion = options.mcVersion;
    this.#ignore = new Set(options.ignorePackets ?? ['keep_alive']);
    this.#maxPacketBytes = options.maxPacketBytes ?? 0;
    this.#maxDiskBytes = options.maxDiskBytes;
    this.#onLimit = options.onLimit;
    this.#onFailure = options.onFailure;

    // e.g. debug-2026-10-30_14-32-05 (local time, sorts chronologically)
    const stamp = new Date(this.timestamp)
      .toLocaleString('sv-SE')
      .replace(' ', '_')
      .replace(/:/g, '-');
    const file = path.resolve(
      options.fileName ?? path.join(RECORDINGS_PATH, `debug-${stamp}`),
    );
    this.fileName = file;
    this.id = path.basename(file);
  }

  get metaFilePath(): string {
    return `${this.fileName}.json`;
  }

  get dataFilePath(): string {
    return `${this.fileName}.log.gz`;
  }

  record(): void {
    fs.mkdirSync(path.dirname(this.fileName), { recursive: true });

    fs.writeFileSync(
      this.metaFilePath,
      JSON.stringify({
        id: this.id,
        name: this.id,
        kind: 'debug',
        version: RECORDER_VERSION,
        timestamp: this.timestamp,
        mcVersion: this.#mcVersion,
        ignoredPackets: [...this.#ignore],
        packetCount: 0,
        duration: 0,
      } satisfies RecordingHeader) + '\n',
    );

    const file = fs.createWriteStream(this.dataFilePath);
    const fail = (err: Error) => {
      console.error('[proxy][recorder] Write stream error:', err);
      this.stop();
      this.#onFailure?.(err);
    };
    file.on('error', fail);
    this.stream = zlib.createGzip();
    this.stream.on('error', fail);
    this.stream.on('data', (chunk: Buffer) => (this.#writtenBytes += chunk.length));
    this.stream.pipe(file);
    // Sync flushes keep the file readable up to the last second if the app dies mid-recording.
    this.#flushTimer = setInterval(() => {
      if (!this.#unflushed) return;
      this.#unflushed = false;
      this.stream?.flush(zlib.constants.Z_SYNC_FLUSH);
    }, 1000);
    this.#start = Date.now();

    this.#handler = (ctx: PacketContext) => this.#onPacket(ctx);
    this.#pipeline.observeRaw(ANY_PACKET, this.#handler);
  }

  #onPacket(ctx: PacketContext): void {
    if (!this.stream || this.#ignore.has(ctx.name)) return;

    // Stored as raw bytes and decoded when the recording is read, so the live
    // stream is never decoded or JSON-encoded for the recorder. Handler edits
    // only exist decoded, so modified packets keep their data.
    const size = ctx.size;
    const packet: StoredPacket = {
      n: ctx.name,
      dt: Date.now() - this.#start,
      ...(this.#maxPacketBytes > 0 && size > this.#maxPacketBytes
        ? { p: { __truncated: true, bytes: size } }
        : ctx.isModified && !ctx.unparsed
          ? { p: ctx.data }
          : { r: ctx.buffer.toString('base64') }),
      m: {
        sessionId: ctx.sessionId,
        sourceParticipantId: ctx.sourceParticipantId,
        targetParticipantId: ctx.targetParticipantId,
        sequence: ctx.sequence,
        phase: ctx.state,
        origin: ctx.origin,
        bytes: size,
        dropped: ctx.isDropped,
        modified: ctx.isModified,
        injections: ctx.injected.length,
        failure: ctx.failure,
      },
      d: ctx.direction,
    };

    const line = this.#serialize(packet);
    if (line === null) return;
    if (this.#writtenBytes > this.#maxDiskBytes) {
      this.stop();
      this.#onLimit?.();
      return;
    }
    this.#write(line);
    this.packetCount++;
  }

  /** Writes a marker line (`m.marker`) between the packets, e.g. a task start for the replay tests. */
  mark(name: string, params: Record<string, unknown>): void {
    if (!this.stream) return;
    const line = this.#serialize({ n: name, dt: Date.now() - this.#start, p: params, m: { marker: true }, d: 'c2s' });
    if (line !== null) this.#write(line);
  }

  #write(line: string): void {
    this.stream!.write(line + '\n');
    this.#unflushed = true;
  }

  /**
   * Serializes a packet to one JSON line, tolerant of values `JSON.stringify`
   * chokes on (BigInt longs, Buffers). If serialization still fails the packet
   * is recorded as a flagged placeholder rather than crashing the recorder.
   */
  #serialize(packet: StoredPacket): string | null {
    try {
      return JSON.stringify(packet, jsonSafeReplacer);
    } catch (error) {
      try {
        return JSON.stringify({
          n: packet.n,
          dt: packet.dt,
          p: { __unserializable: true, error: (error as Error).message },
          m: {},
          d: packet.d,
        } satisfies RecordingPacket);
      } catch {
        return null;
      }
    }
  }

  stop(): void {
    if (this.#handler) {
      this.#pipeline.off(ANY_PACKET, this.#handler);
      this.#handler = null;
    }
    if (this.#flushTimer) clearInterval(this.#flushTimer);
    this.#flushTimer = null;
    if (!this.stream) return;

    this.stream.end();
    this.stream = null;

    try {
      const header = JSON.parse(
        fs.readFileSync(this.metaFilePath, 'utf8'),
      ) as RecordingHeader;
      header.packetCount = this.packetCount;
      header.duration = Date.now() - this.timestamp;
      fs.writeFileSync(this.metaFilePath, JSON.stringify(header));
    } catch (error) {
      console.error('[proxy] failed to finalize recording header:', error);
    }
  }
}
