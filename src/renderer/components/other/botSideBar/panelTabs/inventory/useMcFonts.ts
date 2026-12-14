// Fonts for McText: the vanilla font (Minecraftia) and resource pack glyph textures, which
// load from the bot on demand and stay cached for every dialog that uses them.
import { useEffect, useMemo, useState } from 'react';
import type { McGlyphs } from '../../../../../../common/mcText';
import { vanillaCharWidth } from '../../../../../../common/mcText';
import botEvents from '../../../../../utils/botEvents';

export interface PackTexture {
  url: string;
  width: number;
  height: number;
}

export interface McFonts {
  glyphs?: McGlyphs;
  textures: Map<string, PackTexture>;
  /** Advance of a character in the vanilla font (8 px high) */
  charWidth: (ch: string) => number;
}

const FONT = 'mcFont';
const textures = new Map<string, Promise<PackTexture | null>>();
const loaded = new Map<string, PackTexture>();
const charWidths = new Map<string, number>();
let fontReady: Promise<unknown> | null = null;
let measureContext: CanvasRenderingContext2D | null = null;

function decode(url: string): Promise<PackTexture | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ url, width: image.width, height: image.height });
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

function loadTextures(botId: number, keys: string[]) {
  const missing = keys.filter((key) => !textures.has(key));
  if (missing.length) {
    const urls = botEvents
      .actionAsync(botId, 'promptTextures', missing)
      .catch(() => ({}) as Record<string, string | null>);
    for (const key of missing)
      textures.set(
        key,
        urls.then(async (all) => {
          const texture = all[key] ? await decode(all[key]!) : null;
          if (texture) loaded.set(key, texture);
          else textures.delete(key); // Retry with the next dialog
          return texture;
        }),
      );
  }
  return Promise.all(keys.map((key) => textures.get(key)));
}

/** The bot's table for ASCII, so labels it finds match what is drawn; measured otherwise. */
function charWidth(ch: string) {
  if (ch.charCodeAt(0) < 127) return vanillaCharWidth(ch);
  let width = charWidths.get(ch);
  if (width === undefined) {
    measureContext ??= document.createElement('canvas').getContext('2d')!;
    measureContext.font = `80px ${FONT}`;
    width = measureContext.measureText(ch).width / 10;
    charWidths.set(ch, width);
  }
  return width;
}

/** Fonts once Minecraftia and the glyph textures are loaded, else null. */
export default function useMcFonts(botId: number, glyphs?: McGlyphs): McFonts | null {
  const [fonts, setFonts] = useState<McFonts | null>(null);
  // Prompts arrive as new objects on every inventory update
  const signature = useMemo(() => JSON.stringify(glyphs ?? null), [glyphs]);

  useEffect(() => {
    const glyphs = JSON.parse(signature) as McGlyphs | null;
    let active = true;
    const keys = [
      ...new Set(
        Object.values(glyphs ?? {}).flatMap((font) =>
          Object.values(font).flatMap((glyph) => ('t' in glyph ? [glyph.t] : [])),
        ),
      ),
    ];
    fontReady ??= document.fonts.load(`8px ${FONT}`).catch(() => {});
    Promise.all([fontReady, loadTextures(botId, keys)]).then(() => {
      if (active) setFonts({ glyphs: glyphs ?? undefined, textures: loaded, charWidth });
    });
    return () => {
      active = false;
    };
  }, [botId, signature]);

  return fonts;
}
