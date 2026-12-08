import path from 'path';
import { devicePath } from './portablePaths';
import fs from 'fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type { RecordingHeader } from '../../../../common/types/proxyApi';
import { decodeRecording } from './decodeRecording';

const gzip = promisify(zlib.gzip);
// Sync flush tolerates a file cut off mid-recording (app crash): it decodes up to the last flush.
const gunzip = (data: Buffer) =>
  promisify(zlib.gunzip)(data, { finishFlush: zlib.constants.Z_SYNC_FLUSH });

class Recordings {
  public readonly recordingsPath: string;

  private cache: RecordingHeader[] | null = null;

  constructor() {
    this.recordingsPath = devicePath('recordings');
    if (!existsSync(this.recordingsPath)) {
      mkdirSync(this.recordingsPath, { recursive: true });
    }
  }

  public async update() {
    this.cache = null;
    return this.getRecordings();
  }

  public async getRecordings() {
    if (this.cache) return this.cache;

    let files: string[] = [];
    try {
      files = await fs.readdir(this.recordingsPath);
    } catch {
      this.cache = [];
      return this.cache;
    }

    const contents = await Promise.all(
      files
        .filter((file) => file.endsWith('.json'))
        .map((file) =>
          fs.readFile(path.join(this.recordingsPath, file), 'utf8').catch(() => ''),
        ),
    );
    this.cache = contents
      .map((s) => {
        if (!s) return null;
        try {
          return JSON.parse(s) || null;
        } catch (err) {
          console.info(err);
          return null;
        }
      })
      .filter((recording): recording is RecordingHeader => !!recording);
    return this.cache;
  }

  public addRecording(recording: RecordingHeader) {
    this.cache?.push(recording);
  }

  public async removeRecording(id: string) {
    if (!this.cache) return;
    this.cache = this.cache.filter((recording) => recording.id !== id);
    await Promise.all([
      fs.unlink(path.join(this.recordingsPath, `${id}.json`)).catch(() => {}),
      fs.unlink(path.join(this.recordingsPath, `${id}.log`)).catch(() => {}),
      fs.unlink(path.join(this.recordingsPath, `${id}.log.gz`)).catch(() => {}),
    ]);
  }

  public async updateName(id: string, name: string) {
    const recordings = await this.getRecordings();
    if (/[^a-zA-Z0-9_-]/.test(name)) {
      console.info('Invalid name');
      return;
    }
    const recording = recordings.find((item) => item.id === id);
    if (!recording) {
      console.info(`Recording ${id} not found`);
      return;
    }
    recording.name = name;
    try {
      await fs.writeFile(
        path.join(this.recordingsPath, `${id}.json`),
        JSON.stringify(recording),
      );
    } catch (err) {
      console.error('Failed to save updated recording name:', err);
    }
  }

  public async updateRecordingData(id: string, data: string) {
    if (typeof data !== 'string') {
      console.error('Invalid data');
      return;
    }
    const filePath = this.dataFile(id);
    try {
      await fs.writeFile(filePath, filePath.endsWith('.gz') ? await gzip(data) : data);
    } catch (err) {
      console.error('Failed to write recording data:', err);
    }
  }

  /** The packets of a recording, with raw packets decoded. */
  public async getRecordingData(id: string) {
    const filePath = this.dataFile(id);
    let data: string;
    try {
      const raw = await fs.readFile(filePath);
      data = (filePath.endsWith('.gz') ? await gunzip(raw) : raw).toString('utf8');
    } catch {
      return null;
    }
    const header = (await this.getRecordings()).find((recording) => recording.id === id);
    return header?.mcVersion ? decodeRecording(data, header.mcVersion) : data;
  }

  /** The packet file: gzipped since recorder 2.1, plain `.log` before. */
  private dataFile(id: string) {
    const gz = path.join(this.recordingsPath, `${id}.log.gz`);
    return existsSync(gz) ? gz : path.join(this.recordingsPath, `${id}.log`);
  }
}

export default Recordings;
