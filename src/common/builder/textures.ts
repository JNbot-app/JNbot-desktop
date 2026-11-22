import { parseState } from './blueprint';

/** Scheme the desktop app serves Minecraft block textures on (`<scheme>://block/<file>`). */
export const TEXTURE_SCHEME = 'jnbot-textures';

/** Texture names (relative to `textures/block/`) for the faces of one block state. */
export type BlockFaces = {
  top: string;
  side: string;
  bottom: string;
  /** Faces tinted by biome color: 1 top, 2 side, 4 bottom. */
  tint?: number;
  /** Drawn as two crossed planes (flowers, grass, saplings). */
  cross?: true;
};

/** Per block, its distinct faces, each with the state pairs shared by every variant using them. */
export type TextureIndex = Record<string, [cond: string[], faces: BlockFaces][]>;

/** Faces of the variant matching a block state; the first one if none matches. */
export function facesFor(index: TextureIndex, state: string): BlockFaces | undefined {
  const { name, props } = parseState(state);
  const variants = index[name];
  if (!variants) return;
  const pairs = new Set(Object.entries(props).map(([k, v]) => `${k}=${v}`));
  return (variants.slice(1).find(([cond]) => cond.length && cond.every((p) => pairs.has(p))) ?? variants[0])[1];
}
