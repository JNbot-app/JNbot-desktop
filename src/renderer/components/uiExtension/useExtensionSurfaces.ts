import { useEffect, useState } from 'react';
import type { UiSurface, UiSurfacesResult } from 'common/uiExtension';
import {
  selectActiveServerId,
  selectJNdata,
  selectMacros,
  useSettingsStore,
} from 'renderer/redux/settings';

const cache = new Map<string, Promise<UiSurfacesResult>>();
const NONE: UiSurface[] = [];

/**
 * The views the active profile's UI extension provides (`null` while that is
 * being checked). Asked once per extension version, so callers can cheaply
 * decide whether to show a view.
 */
export function useExtensionSurfaces(): Omit<UiSurfacesResult, 'surfaces'> & {
  profileKey: string;
  surfaces: UiSurface[] | null;
} {
  const profileKey = useSettingsStore(selectActiveServerId) ?? '';
  const script = useSettingsStore((state) => selectJNdata(state)?.data?.[profileKey]?.profileUiAction);
  const editedAt = useSettingsStore(
    (state) => selectMacros(state).list.find((macro) => macro.pluginId === script?.pluginId)?.editedAt,
  );
  const key = script ? `${profileKey}\0${JSON.stringify(script)}\0${editedAt ?? ''}` : '';
  const [result, setResult] = useState<{ key: string; value: UiSurfacesResult }>({ key: '', value: { surfaces: NONE } });

  useEffect(() => {
    if (!key) return undefined;
    let active = true;
    let request = cache.get(key);
    if (!request) {
      request = window.ipcRenderer
        .get<UiSurfacesResult>('UI_EXT_SURFACES', { profileKey })
        .catch((error: unknown) => {
          console.warn('[ui-ext] UI_EXT_SURFACES failed', profileKey, error);
          // Ask again next time instead of hiding the extension until it is edited.
          cache.delete(key);
          return { surfaces: [] };
        });
      cache.set(key, request);
    }
    request.then((value) => active && setResult({ key, value }));
    return () => {
      active = false;
    };
  }, [key, profileKey]);

  if (!key) return { profileKey, surfaces: NONE };
  if (result.key !== key) return { profileKey, surfaces: null };
  return { ...result.value, profileKey, surfaces: result.value.surfaces ?? NONE };
}
