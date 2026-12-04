import { useCallback } from 'react';
import {
  createInstallation,
  selectedInstallation,
  type LauncherInstallation,
  type LauncherSettings,
} from '../../common/launcher';
import { useSettingsStore } from '../redux/settings';
import { setLauncherOptions } from '../redux/settingReducers';
import type { MinecraftLauncherTypes } from '../../common/CommonEnums';
import useAppApi from './useAppApi';

/** The device's launcher settings plus the edits the launcher UI makes to them. */
export const useLauncherSettings = () => {
  const launcher = useSettingsStore((state) => state.launcherOptions);
  const installation = selectedInstallation(launcher);

  const update = useCallback(
    (patch: Partial<LauncherSettings>) => {
      setLauncherOptions({ ...launcher, ...patch });
    },
    [launcher],
  );

  const updateInstallation = useCallback(
    (id: string, patch: Partial<LauncherInstallation>) =>
      update({
        installations: launcher.installations.map((i) =>
          i.id === id ? { ...i, ...patch } : i,
        ),
      }),
    [launcher, update],
  );

  /** Adds a copy of the selected installation's version and loader, without mods. */
  const addInstallation = useCallback(() => {
    const created = createInstallation({
      version: installation.version,
      launcherFlags: installation.launcherFlags,
    });
    update({
      installations: [...launcher.installations, created],
      selected: created.id,
    });
    return created;
  }, [installation, launcher, update]);

  const removeInstallation = useCallback(
    (id: string) => {
      const installations = launcher.installations.filter((i) => i.id !== id);
      if (!installations.length) return;
      update({
        installations,
        selected:
          launcher.selected === id ? installations[0].id : launcher.selected,
      });
    },
    [launcher, update],
  );

  return {
    launcher,
    installation,
    update,
    updateInstallation,
    addInstallation,
    removeInstallation,
  };
};

/**
 * Moves an installation to another version and/or loader. The backend finds
 * every mod again for the new target and turns off the ones that don't exist.
 */
export const useRetargetInstallation = () => {
  const { message } = useAppApi();
  return useCallback(
    async (
      installationId: string,
      target: { version?: string; launcherFlags?: MinecraftLauncherTypes },
    ) => {
      // Show the new target at once; the backend's saved result replaces it.
      const before = useSettingsStore.getState().launcherOptions;
      useSettingsStore.setState({
        launcherOptions: {
          ...before,
          installations: before.installations.map((i) => (i.id === installationId ? { ...i, ...target } : i)),
        },
      });
      try {
        const { dropped } = await window.ipcRenderer.get<{ dropped: string[] }>(
          'RETARGET_INSTALLATION',
          { installationId, ...target },
        );
        if (dropped.length) message.warning(`Turned off (not available): ${dropped.join(', ')}`);
      } catch (error) {
        useSettingsStore.setState({ launcherOptions: before });
        message.error(error instanceof Error ? error.message : "Couldn't change the installation");
      }
    },
    [message],
  );
};
