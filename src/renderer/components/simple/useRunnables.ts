import { useMemo } from 'react';
import type { MacroInfo } from '../../../main/src/types';
import { sortScripts, type ProfileScript } from '../../../common/profileScripts';
import { chainPluginId } from '../../../common/chains';
import { useSettingsStore, selectJNDataByServer, selectMacros } from '../../redux/settings';

export type Runnable = { script: ProfileScript; info?: MacroInfo };

/** Everything the user can run: the profile's scripts, their routines (chains), then their plugins. */
export const useRunnables = (): Runnable[] => {
  const profile = useSettingsStore(selectJNDataByServer);
  const { list } = useSettingsStore(selectMacros);
  const scriptSettings = useSettingsStore((s) => s.settings.scripts);
  const chains = scriptSettings?.chains;

  return useMemo(() => {
    const scripts = sortScripts(profile.data?.scripts ?? []).filter((s) => !s.hidden);
    const inProfile = new Set(scripts.map((s) => s.pluginId).filter(Boolean));
    const asRunnable = (info: MacroInfo): Runnable => ({
      script: { id: info.pluginId, pluginId: info.pluginId, source: { kind: 'plugin', pluginId: info.pluginId } } as ProfileScript,
      info,
    });
    return [
      ...scripts.map((script) => ({ script })),
      ...Object.values(chains ?? {})
        .filter((chain) => chain.chains.length > 0)
        .map((chain) =>
          asRunnable({
            pluginId: chainPluginId(chain.id),
            name: scriptSettings?.[chain.id]?.name ?? chain.name ?? 'Routine',
            description: scriptSettings?.[chain.id]?.description,
          } as MacroInfo),
        ),
      ...list.filter((plugin) => !inProfile.has(plugin.pluginId)).map(asRunnable),
    ];
    // Only the chains and their names matter, not every script setting.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.data?.scripts, list, chains]);
};
