import { useEffect, useState } from 'react';
import { create } from 'zustand';
import {
  initialLauncherState,
  isMinecraftCrashInfo,
  isMinecraftInstallProgressPayload,
  isMinecraftLaunchStatusPayload,
  launcherStateReducer,
  type LauncherAction,
  type LauncherState,
} from './launcherState';

/**
 * How long the launch has run, minus time spent downloading: launches with
 * nothing to download are timed against the last one to estimate progress.
 */
type LaunchClock = { start: number; downloadMs: number; downloadingSince?: number };

/**
 * The latest Minecraft launch, kept outside any component so leaving the
 * launcher and coming back still shows it.
 */
export const useLaunchStore = create<{ state: LauncherState; installationId?: string; clock?: LaunchClock }>(() => ({
  state: initialLauncherState,
}));

const isLaunchingState = (state: LauncherState) =>
  state.kind === 'preparing' || state.kind === 'downloading' || state.kind === 'starting';

/** Whether a game is on its way: preparing, downloading or starting. */
export const useLaunching = () => useLaunchStore((s) => isLaunchingState(s.state));

// A download with real progress is shown as such; 0% is just the file check.
const isDownloading = (state: LauncherState) => state.kind === 'downloading' && state.percent > 0;
const activeMs = (clock: LaunchClock, now: number) =>
  now - clock.start - clock.downloadMs - (clock.downloadingSince ? now - clock.downloadingSince : 0);

const DURATION_KEY = 'jnbot.launchDuration.';
const DEFAULT_DURATION_MS = 20_000;

export const dispatchLaunch = (action: LauncherAction, installationId?: string) =>
  useLaunchStore.setState((current) => {
    const state = launcherStateReducer(current.state, action);
    const id = installationId ?? current.installationId;
    const now = Date.now();
    let clock = action.type === 'request' ? { start: now, downloadMs: 0 } : current.clock;
    if (clock) {
      if (isDownloading(state) && !clock.downloadingSince) clock = { ...clock, downloadingSince: now };
      else if (!isDownloading(state) && clock.downloadingSince)
        clock = { ...clock, downloadMs: clock.downloadMs + now - clock.downloadingSince, downloadingSince: undefined };
      if (state.kind === 'running' && current.state.kind !== 'running' && id)
        localStorage.setItem(DURATION_KEY + id, String(activeMs(clock, now)));
    }
    return { state, installationId: id, clock };
  });

/** Up to 90% by the last launch's duration, then creeping towards 99% until the window opens. */
const estimate = (elapsed: number, expected: number) =>
  elapsed < expected ? (90 * elapsed) / expected : 90 + 9 * (1 - Math.exp(-(elapsed - expected) / expected));

/**
 * The launch's progress in percent while it runs: a download's own progress,
 * otherwise an estimate from how long this installation took to start last time.
 */
export function useLaunchProgress(installationId: string): number | undefined {
  const state = useLaunchStore((s) => s.state);
  const clock = useLaunchStore((s) => s.clock);
  const current = useLaunchStore((s) => s.installationId);
  const launching = current === installationId && isLaunchingState(state) && !!clock;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!launching) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [launching]);

  if (!launching || !clock) return undefined;
  if (isDownloading(state)) return state.kind === 'downloading' ? state.percent : undefined;
  const expected = Number(localStorage.getItem(DURATION_KEY + installationId)) || DEFAULT_DURATION_MS;
  return Math.floor(estimate(Math.max(0, activeMs(clock, now)), expected));
}

let listening = false;
/** Follows launch progress from the main process; safe to call repeatedly. */
export function listenToLaunches(): void {
  if (listening) return;
  listening = true;
  window.ipcRenderer.on('MC_INSTALL_PROGRESS', (data: unknown) => {
    if (isMinecraftInstallProgressPayload(data)) dispatchLaunch({ type: 'progress', payload: data });
  });
  window.ipcRenderer.on('MC_LAUNCH_STATUS', (data: unknown) => {
    if (isMinecraftLaunchStatusPayload(data)) dispatchLaunch({ type: 'status', payload: data });
  });
  window.ipcRenderer.on('MC_LAUNCH_CRASH_INFO', (data: unknown) => {
    if (isMinecraftCrashInfo(data)) dispatchLaunch({ type: 'crash', payload: data });
  });
}
