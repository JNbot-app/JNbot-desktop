/** Runs the build engine off the UI thread; large builds take seconds. */
import { buildFromSpec } from 'common/builder/engine';
import type { BuildSpec } from 'common/builder/spec';
import type { BuildMessage } from './useBuild';

const post = (message: BuildMessage, transfer: Transferable[] = []) => self.postMessage(message, { transfer });

self.onmessage = ({ data: text }: MessageEvent<string>) => {
  let spec: BuildSpec;
  try {
    spec = JSON.parse(text);
  } catch (error) {
    return post({ error: (error as Error).message });
  }
  try {
    const { blueprint: bp, warnings } = buildFromSpec(spec);
    const { size, palette, blocks, entities, meta } = bp;
    post({ spec, warnings, blueprint: { size, palette, blocks, entities, meta } }, [blocks.buffer]);
  } catch (error) {
    post({ spec, error: (error as Error).message });
  }
};
