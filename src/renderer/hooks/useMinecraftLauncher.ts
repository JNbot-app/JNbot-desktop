import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  LaunchMinecraftOptions,
  MinecraftLaunchLogSnapshot,
} from '../../main/src/types';
import {
  initialLauncherState,
  isMinecraftLaunchLogBatch,
  isMinecraftLaunchLogSnapshot,
  mergeSnapshots,
  type LauncherState,
} from './launcherState';
import { dispatchLaunch, listenToLaunches, useLaunchStore } from './launchStore';

interface UseMinecraftLauncherProps {
  installationId: string;
  username: string;
  message: {
    warning: (_content: string) => void;
    info: (_content: string) => void;
    error: (_content: string) => void;
  };
}

const currentBridgeInstanceId = (state: LauncherState): string | null =>
  state.kind === 'idle' ? null : state.bridgeInstanceId;

export const useMinecraftLauncher = ({
  installationId,
  username,
  message,
}: UseMinecraftLauncherProps) => {
  // The last launch shows on its own installation only.
  const launchState = useLaunchStore((s) =>
    s.installationId === installationId ? s.state : initialLauncherState,
  );
  const launchStateRef = useRef(launchState);
  const [logsSnapshot, setLogsSnapshot] =
    useState<MinecraftLaunchLogSnapshot | null>(null);
  const [isLogsOpen, setIsLogsOpen] = useState(false);
  const logsOpenRef = useRef(false);
  const [isCrashReportOpen, setIsCrashReportOpen] = useState(false);

  useEffect(() => {
    launchStateRef.current = launchState;
  }, [launchState]);

  useEffect(() => {
    listenToLaunches();

    const removeLogListener = window.ipcRenderer.on(
      'MC_LAUNCH_LOGS',
      (data: unknown) => {
        if (!logsOpenRef.current || !isMinecraftLaunchLogBatch(data)) return;
        const activeId = currentBridgeInstanceId(launchStateRef.current);
        if (activeId && activeId !== data.bridgeInstanceId) return;

        setLogsSnapshot((current) =>
          data.reset ? data : mergeSnapshots(current, data),
        );
      },
    );

    return () => removeLogListener?.();
  }, []);

  const handlePlay = useCallback(async () => {
    if (!username) {
      message.warning('Pick an account first');
      return;
    }

    const bridgeInstanceId = crypto.randomUUID();
    dispatchLaunch({ type: 'request', bridgeInstanceId }, installationId);
    setLogsSnapshot(null);
    setIsCrashReportOpen(false);

    try {
      // The main process fills version, loader, mods and settings from the installation.
      const options: Partial<LaunchMinecraftOptions> = {
        installationId,
        username,
        bridgeInstanceId,
      };
      await window.ipcRenderer.get('LAUNCH_MINECRAFT', options);
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'Failed to launch Minecraft';
      dispatchLaunch({ type: 'request-failed', message: errorMessage });
      message.error(errorMessage);
    }
  }, [installationId, username, message]);

  const openLogs = useCallback(async () => {
    logsOpenRef.current = true;
    setIsLogsOpen(true);
    const bridgeInstanceId = currentBridgeInstanceId(launchStateRef.current);
    if (!bridgeInstanceId) return;
    try {
      const data: unknown = await window.ipcRenderer.get(
        'GET_MC_LAUNCH_LOGS',
        bridgeInstanceId,
      );
      if (!isMinecraftLaunchLogSnapshot(data)) return;

      const activeId = currentBridgeInstanceId(launchStateRef.current);
      if (activeId && activeId !== data.bridgeInstanceId) return;
      setLogsSnapshot((current) => mergeSnapshots(current, data));
    } catch {
      message.error('Failed to load launch logs');
    }
  }, [message]);

  const closeLogs = useCallback(() => {
    logsOpenRef.current = false;
    setIsLogsOpen(false);
    setLogsSnapshot(null);
  }, []);

  const clearLogs = useCallback(async () => {
    const bridgeInstanceId = logsSnapshot?.bridgeInstanceId;
    if (!bridgeInstanceId) return;
    try {
      const cleared = await window.ipcRenderer.get(
        'CLEAR_MC_LAUNCH_LOGS',
        bridgeInstanceId,
      );
      if (cleared) {
        setLogsSnapshot({
          bridgeInstanceId,
          entries: [],
          truncated: false,
        });
      }
    } catch {
      message.error('Failed to clear launch logs');
    }
  }, [logsSnapshot?.bridgeInstanceId, message]);

  const isLaunching =
    launchState.kind === 'preparing' ||
    launchState.kind === 'downloading' ||
    launchState.kind === 'starting';

  return {
    launchState,
    isLaunching,
    logsSnapshot,
    isLogsOpen,
    openLogs,
    closeLogs,
    clearLogs,
    isCrashReportOpen,
    openCrashReport: () => setIsCrashReportOpen(true),
    closeCrashReport: () => setIsCrashReportOpen(false),
    handlePlay,
  };
};
