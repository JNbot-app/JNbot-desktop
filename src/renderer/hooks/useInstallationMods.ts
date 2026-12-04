import { useCallback, useEffect, useMemo, useState } from 'react';
import type { LauncherInstallation } from '../../common/launcher';
import type { ModInfo, ModList, ModpackInfo } from '../../main/src/types';

type Kind = 'mod' | 'modpack';

/** Last mod list per installation, so the launcher shows it at once on return. */
const lastLists = new Map<string, ModList>();

/** The mods and modpacks turned on for an installation, with add/remove. */
export const useInstallationMods = (installation: LauncherInstallation) => {
  const { id, version, mods: modIds, modPacks: packIds } = installation;
  const [list, setList] = useState<ModList | null>(() => lastLists.get(id) ?? null);

  // Refetch when the installation's lists change (they arrive with the settings).
  const key = `${id}|${version}|${modIds.join()}|${packIds.join()}`;
  useEffect(() => {
    let active = true;
    const known = lastLists.get(id);
    if (known) setList(known);
    window.ipcRenderer
      .get<ModList>('LAUNCHER_MODS', id)
      .then((next) => {
        lastLists.set(id, next);
        if (active) setList(next);
      })
      .catch(() => active && setList(null));
    return () => {
      active = false;
    };
    // `key` covers id, version and both lists.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const { mods, modpacks } = useMemo(() => {
    const on = new Set(modIds);
    const packsOn = new Set(packIds);
    return {
      mods: (list?.mods ?? []).filter((m) => on.has(m.id)),
      modpacks: (list?.modpacks ?? []).filter((m) => packsOn.has(m.id)),
    };
  }, [list, modIds, packIds]);

  /** Whether a Modrinth project (or version id) is on. */
  const isActive = useCallback(
    (projectOrId: string, type: Kind) =>
      (type === 'modpack' ? modpacks : mods).some(
        (m: ModInfo | ModpackInfo) => m.id === projectOrId || m.projectId === projectOrId,
      ),
    [mods, modpacks],
  );

  const add = useCallback(
    (modId: string, type: Kind, isProject = true) =>
      window.ipcRenderer.get<ModList>('ADD_MINECRAFT_MOD', {
        installationId: id,
        modId,
        type,
        isProject,
      }),
    [id],
  );

  const remove = useCallback(
    (modId: string, type: Kind) =>
      window.ipcRenderer.get<ModList>('REMOVE_MINECRAFT_MOD', {
        installationId: id,
        modId,
        type,
      }),
    [id],
  );

  return { mods, modpacks, isActive, add, remove, loading: !list };
};
