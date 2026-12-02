import { useEffect, useRef, useState } from 'react';
import { Blueprint, type BlueprintEntity, type BlueprintMeta, type Vec3 } from 'common/builder/blueprint';
import type { BuildSpec } from 'common/builder/spec';
import BuildWorker from './build.worker?worker';

export type BuildMessage = {
  spec?: BuildSpec;
  warnings?: string[];
  error?: string;
  blueprint?: { size: Vec3; palette: string[]; blocks: Uint16Array; entities: BlueprintEntity[]; meta: BlueprintMeta };
};
export type BuildResult = Omit<BuildMessage, 'blueprint'> & { blueprint?: Blueprint; building?: boolean };

/**
 * Builds the spec text in a worker so large builds don't freeze the app.
 * Only the newest text waits while a build runs; older edits are skipped.
 */
export default function useBuild(text: string): BuildResult {
  const [result, setResult] = useState<BuildResult>({});
  const [building, setBuilding] = useState(true);
  const queue = useRef<{ worker: Worker; busy: boolean; next?: string }>();

  useEffect(() => {
    const worker = new BuildWorker();
    const q: { worker: Worker; busy: boolean; next?: string } = { worker, busy: false };
    worker.onmessage = ({ data }: MessageEvent<BuildMessage>) => {
      if (q.next === undefined) {
        q.busy = false;
        setBuilding(false);
      } else worker.postMessage(q.next);
      q.next = undefined;
      const { blueprint: raw, ...rest } = data;
      let blueprint: Blueprint | undefined;
      if (raw) {
        blueprint = new Blueprint(raw.size, raw.palette, raw.blocks, raw.meta);
        blueprint.entities = raw.entities;
      }
      setResult({ ...rest, blueprint });
    };
    queue.current = q;
    return () => worker.terminate();
  }, []);

  useEffect(() => {
    const q = queue.current!;
    if (q.busy) q.next = text;
    else {
      q.busy = true;
      setBuilding(true);
      q.worker.postMessage(text);
    }
  }, [text]);

  return { ...result, building };
}
