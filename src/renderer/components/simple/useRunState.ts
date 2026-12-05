import { useState } from 'react';
import { ScriptControl } from '../../../common/CommonEnums';
import type { MacroInfo } from '../../../main/src/types';
import { useSettingsStore, selectScripts } from '../../redux/settings';
import { useScriptProgress } from '../../hooks/useScriptProgress';
import { usePluginActions } from '../macros/usePluginActions';

/** Whether a plugin runs, how far it got, and the buttons to start or stop it. */
export const useRunState = (info: Pick<MacroInfo, 'pluginId' | 'name'> | undefined, profileScript = false) => {
  const scripts = useSettingsStore(selectScripts);
  const actions = usePluginActions();
  const progressById = useScriptProgress();
  const [busy, setBusy] = useState(false);
  // The runner doesn't report pausing, so it is kept here, per run.
  const [pausedRun, setPausedRun] = useState<string>();

  const instance = info
    ? Object.values(scripts.raw).find((s) => (s.pluginId ?? s.scriptId) === info.pluginId)
    : undefined;
  const p = instance ? progressById[instance.instanceId] : undefined;
  const hasProgress = !!p && p.total > 0;
  const paused = !!instance && pausedRun === instance.instanceId;

  return {
    running: !!instance,
    busy: busy || !info,
    progress: hasProgress ? `${p.current} / ${p.total}` : undefined,
    percent: hasProgress ? Math.min(100, (p.current / p.total) * 100) : undefined,
    start: async () => {
      if (!info) return;
      setBusy(true);
      try {
        await actions.run(profileScript ? { name: info.name, pluginId: info.pluginId } : info);
      } finally {
        setBusy(false);
      }
    },
    stop: () => instance && scripts.stop(instance.instanceId),
    /** The buttons the running plugin offers (ScriptControl bits), and pressing one. */
    controls: instance?.controls ?? 0,
    control: (bit: number) => instance && scripts.sendControl(instance.instanceId, bit),
    paused,
    togglePause: () => {
      if (!instance) return;
      scripts.sendControl(instance.instanceId, paused ? ScriptControl.RESUME : ScriptControl.PAUSE);
      setPausedRun(paused ? undefined : instance.instanceId);
    },
  };
};
