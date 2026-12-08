import { useEffect, useState } from 'react';
import { MinecraftLauncherTypes } from '../../common/CommonEnums';
import type { VersionInfo } from '../../main/src/functions/minecraft/launcher/MinecraftLauncherTypes';

export type VersionItem = {
  id: string;
  type: 'release' | 'snapshot' | 'legacy';
  launcherType: MinecraftLauncherTypes;
};

let cached: Promise<VersionItem[]> | undefined;

/** Versions the launcher can install, per loader; fetched once per session. */
export const useVersions = () => {
  const [versions, setVersions] = useState<VersionItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    cached ??= window.ipcRenderer
      .get<VersionInfo[]>('GET_MINECRAFT_VERSIONS')
      .then((list) =>
        list.map((v) => ({
          id: v.id,
          type: v.type as VersionItem['type'],
          launcherType: v.launcherType ?? MinecraftLauncherTypes.VANILLA,
        })),
      );
    cached
      .then((list) => active && setVersions(list))
      .catch(() => {
        cached = undefined;
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  return { versions, loading };
};
