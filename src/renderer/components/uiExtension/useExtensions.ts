import { useEffect, useMemo, useState } from 'react';
import {
  enabledExtensions,
  type UiExtensionInfo,
  type UiSurface,
  type UiSurfacesResult,
} from 'common/uiExtension';
import {
  selectActiveServerId,
  selectJNdata,
  selectMacros,
  selectSettings,
  useSettingsStore,
} from 'renderer/redux/settings';

const cache = new Map<string, Promise<UiSurfacesResult>>();
const NONE: UiExtensionInfo[] = [];

/**
 * The active profile's UI extensions that started (`null` while that is being
 * checked): its own ones plus the library ones turned on for it. Asked once
 * per set of extension versions, so callers can cheaply decide what to show.
 */
export function useExtensions(): { profileKey: string; extensions: UiExtensionInfo[] | null } {
  const profileKey = useSettingsStore(selectActiveServerId) ?? '';
  // A string, so the selector is stable while nothing relevant changes.
  const key = useSettingsStore((state) => {
    const data = selectJNdata(state)?.data?.[profileKey];
    const macros = selectMacros(state).list;
    const list = enabledExtensions(data?.profileUiActions, macros, selectSettings(state).pluginData, data?.disallowedPlugins);
    if (!list.length) return '';
    const editedAt = (pluginId: string) => macros.find((macro) => macro.pluginId === pluginId)?.editedAt ?? '';
    return JSON.stringify([profileKey, list.map(({ pluginId, script }) => [script ?? pluginId, editedAt(pluginId)])]);
  });
  const [result, setResult] = useState<{ key: string; value: UiExtensionInfo[] }>({ key: '', value: NONE });

  useEffect(() => {
    if (!key) return undefined;
    let active = true;
    let request = cache.get(key);
    if (!request) {
      request = window.ipcRenderer.get<UiSurfacesResult>('UI_EXT_SURFACES', { profileKey }).catch((error: unknown) => {
        console.warn('[ui-ext] UI_EXT_SURFACES failed', profileKey, error);
        // Ask again next time instead of hiding the extensions until one is edited.
        cache.delete(key);
        return { extensions: NONE };
      });
      cache.set(key, request);
    }
    request.then((value) => active && setResult({ key, value: value.extensions ?? NONE }));
    return () => {
      active = false;
    };
  }, [key, profileKey]);

  if (!key) return { profileKey, extensions: NONE };
  return { profileKey, extensions: result.key === key ? result.value : null };
}

/** The active profile's extensions that have a view for `surface` (`null` while loading). */
export function useSurfaceExtensions(surface: UiSurface) {
  const { profileKey, extensions } = useExtensions();
  const list = useMemo(
    () => extensions && extensions.filter((extension) => extension.surfaces.includes(surface)),
    [extensions, surface],
  );
  return { profileKey, extensions: list };
}

/** Whether a UI extension shows on the active profile. */
export const useExtensionEnabled = (pluginId: string) =>
  useSettingsStore((state) => {
    const data = selectJNdata(state)?.data?.[selectActiveServerId(state) ?? ''];
    return enabledExtensions(data?.profileUiActions, selectMacros(state).list, selectSettings(state).pluginData).some(
      (extension) => extension.pluginId === pluginId,
    );
  });
