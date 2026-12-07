/**
 * Runs the seed finder's GPU search (workers/bot/seedFinder/gpuPage.ts) for bot workers: Node has
 * no WebGPU, Chromium does, so it lives in a hidden window that closes again when idle.
 */
import { app, BrowserWindow, ipcMain } from 'electron';
import fs from 'fs';
import path from 'path';
import { GPU_PAGE } from '../workers/bot/seedFinder/gpuPage';
import type { GpuRequest } from '../workers/bot/seedFinder/gpuJob';

export interface GpuReply {
  /** The adapter's name. */
  name?: string;
  /** Structure seeds found, as (lo, hi) pairs of their low 48 bits. */
  seeds?: number[];
  /** Biome pre-filter survivors, packed as (lowIdx << 16) | high16. */
  hits?: number[];
  /** True when the GPU survivor buffer filled up and the batch should be split. */
  overflow?: boolean;
  error?: string;
}

const IDLE_MS = 60_000;

let window: Promise<BrowserWindow> | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let next = 0;
const pending = new Map<number, (reply: GpuReply) => void>();

function open(): Promise<BrowserWindow> {
  window ??= (async () => {
    ipcMain.on('seed-gpu', (_event, { id, ...reply }) => {
      pending.get(id)?.(reply);
      pending.delete(id);
    });
    const win = new BrowserWindow({
      show: false,
      webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
    });
    // Closing the app's windows quits it: this hidden one must not keep it running.
    const main = BrowserWindow.getAllWindows().find((other) => other !== win);
    main?.once('closed', () => !win.isDestroyed() && win.destroy());
    win.on('closed', () => {
      window = null;
      ipcMain.removeAllListeners('seed-gpu');
      pending.forEach((resolve) => resolve({ error: 'The GPU window closed.' }));
      pending.clear();
    });
    // WebGPU needs a secure context, which a file page is and about:blank is not.
    const page = path.join(app.getPath('temp'), 'jnbot-seed-gpu.html');
    fs.writeFileSync(page, '<!doctype html><title>Seed finder</title>');
    await win.loadFile(page);
    // Ends in a value that can be sent back: the page's last one cannot.
    await win.webContents.executeJavaScript(`${GPU_PAGE};0`);
    return win;
  })().catch((error) => {
    window = null;
    throw error;
  });
  return window;
}

/** Runs one range of a GPU job, or with `null` only says whether there is a GPU. */
export async function runSeedGpu(job: GpuRequest | null): Promise<GpuReply> {
  if (!BrowserWindow) return { error: 'No GPU in this build.' };
  clearTimeout(idle);
  try {
    const win = await open();
    const id = next++;
    return await new Promise<GpuReply>((resolve) => {
      pending.set(id, resolve);
      win.webContents.send('seed-gpu', { id, job });
    });
  } catch (error) {
    return { error: String((error as Error)?.message ?? error) };
  } finally {
    clearTimeout(idle);
    idle = setTimeout(() => {
      if (!pending.size) void window?.then((win) => win.destroy());
    }, IDLE_MS);
  }
}
