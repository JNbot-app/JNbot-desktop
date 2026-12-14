import { useEffect, useState } from 'react';

export type ScriptProgress = { current: number; total: number; eta?: number };

/** Progress the running scripts report, by instance id. */
export const useScriptProgress = () => {
  const [progress, setProgress] = useState<Record<string, ScriptProgress>>({});

  useEffect(() => {
    const removeListener = window.ipcRenderer.on('PROGRESS_UPDATE', (p: any) => {
      if (!p) return;
      if (typeof p.total === 'number' && typeof p.current === 'number') {
        if (!p.instanceId) return;
        setProgress((pr) => ({ ...pr, [p.instanceId]: { current: p.current, total: p.total, eta: p.eta } }));
      } else {
        setProgress(p);
      }
    });
    window.ipcRenderer.action('SCRIPT_PROGRESS');
    return () => removeListener();
  }, []);

  return progress;
};
