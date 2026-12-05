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
 * The latest Minecraft launch, kept outside any component so leaving the
 * launcher and coming back still shows it.
 */
export const useLaunchStore = create<{ state: LauncherState; installationId?: string }>(() => ({
  state: initialLauncherState,
}));

export const dispatchLaunch = (action: LauncherAction, installationId?: string) =>
  useLaunchStore.setState((current) => ({
    state: launcherStateReducer(current.state, action),
    installationId: installationId ?? current.installationId,
  }));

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
