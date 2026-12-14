// Minecraft text as the game lays it out, in GUI pixels: per-character advances (resource
// pack glyphs, space providers, the vanilla font), word wrapping and centring. Shared by
// the UI, which draws it, and the bot, which finds what each clickable part of a dialog says.
// Pack UIs position their glyphs with negative spaces, so this must match the game exactly.

/** Styled piece of a text component, keeping the font for resource pack glyphs (see textRuns.js). */
export interface McRun {
  text: string;
  /** Font id such as `dialogs:ui`; the default font when missing */
  font?: string;
  /** `#RRGGBB` */
  color?: string;
  /** CSS colour; null hides the shadow, missing uses the default one */
  shadow?: string | null;
  bold?: boolean;
  italic?: boolean;
  underlined?: boolean;
  strikethrough?: boolean;
  obfuscated?: boolean;
  /** `custom` clicks run in the bot: `value` is their index for `promptClick` */
  click?: { action: string; value: string };
  hover?: string;
}

/** Cell of a glyph texture `t`, `opaque` pixels wide (texture pixels), drawn `height` GUI pixels high. */
export interface McTextureGlyph {
  t: string;
  x: number;
  y: number;
  w: number;
  h: number;
  opaque: number;
  ascent: number;
  height: number;
}

/** Resource pack glyph: a space (`advance`), a texture cell, or text drawn with the vanilla font. */
export type McGlyph =
  | { advance: number }
  | McTextureGlyph
  | { ascent: number; height: number };

/** Glyphs by font id, then character */
export type McGlyphs = Record<string, Record<string, McGlyph>>;

export interface TextPiece {
  kind: 'text';
  x: number;
  width: number;
  text: string;
  run: McRun;
  ascent: number;
  height: number;
}

export interface GlyphPiece {
  kind: 'glyph';
  x: number;
  /** Drawn width */
  width: number;
  run: McRun;
  glyph: McTextureGlyph;
}

export type Piece = TextPiece | GlyphPiece;

export interface Line {
  width: number;
  pieces: Piece[];
}

export const LINE_HEIGHT = 9;
const DEFAULT_FONT = 'minecraft:default';
const VANILLA_TEXT = { ascent: 7, height: 8 };
// Advances of the vanilla font's ASCII characters (space to ~)
const ASCII_WIDTHS = '42466662555626266666666666225656766666666466666666666666666464663666665662653666666646666665257';

/** Advance of a character in the vanilla font; a guess outside ASCII. */
export function vanillaCharWidth(ch: string) {
  const code = ch.charCodeAt(0);
  return code >= 32 && code < 127 ? Number(ASCII_WIDTHS[code - 32]) : 6;
}

export const isPrivateUse = (cp: number) =>
  (cp >= 0xe000 && cp <= 0xf8ff) || cp >= 0xf0000;

/** Text without resource pack characters, e.g. for labels. */
export const plainText = (text: string) =>
  [...text].filter((ch) => !isPrivateUse(ch.codePointAt(0)!)).join('');

/** x of a centred line in a box, like the game rounds it. */
export const lineLeft = (boxWidth: number, lineWidth: number) =>
  Math.floor(boxWidth / 2) - Math.trunc(lineWidth / 2);

/**
 * Advance of a vanilla font character drawn `height` pixels high. Like any bitmap glyph the
 * game rounds its scaled ink width (the 8 pixel advance less its 1 pixel gap) to whole pixels.
 */
function scaledAdvance(ch: string, height: number, charWidth: (ch: string) => number) {
  if (ch === ' ') return 4; // A space provider, never scaled
  const advance = charWidth(ch);
  return height === 8 ? advance : Math.floor(0.5 + ((advance - 1) * height) / 8) + 1;
}

interface Atom {
  ch: string;
  run: McRun;
  advance: number;
  text?: { ascent: number; height: number };
  glyph?: McTextureGlyph;
  width?: number;
}

function toAtoms(runs: McRun[], glyphs: McGlyphs | undefined, charWidth: (ch: string) => number) {
  const atoms: Atom[] = [];
  for (const run of runs) {
    const font = glyphs?.[run.font ?? DEFAULT_FONT];
    const bold = run.bold ? 1 : 0;
    for (const ch of run.text) {
      if (ch === '\n') {
        atoms.push({ ch, run, advance: 0 });
        continue;
      }
      const glyph = font?.[ch];
      if (glyph && 'advance' in glyph) {
        atoms.push({ ch, run, advance: glyph.advance + bold });
      } else if (glyph && 't' in glyph) {
        const width = glyph.opaque * (glyph.height / glyph.h);
        atoms.push({ ch, run, glyph, width, advance: Math.floor(0.5 + width) + 1 + bold });
      } else if (glyph || !isPrivateUse(ch.codePointAt(0)!)) {
        // Unknown pack characters are left out instead of drawn as boxes
        const text = glyph ?? VANILLA_TEXT;
        atoms.push({ ch, run, text, advance: scaledAdvance(ch, text.height, charWidth) + bold });
      }
    }
  }
  return atoms;
}

/** The game's line breaking: at a newline, or at the last space once a line gets too wide. */
function wrap(atoms: Atom[], maxWidth?: number) {
  const lines: Atom[][] = [];
  let line: Atom[] = [];
  let width = 0;
  for (const atom of atoms) {
    if (atom.ch === '\n') {
      lines.push(line);
      line = [];
      width = 0;
      continue;
    }
    line.push(atom);
    width += atom.advance;
    if (maxWidth === undefined || width <= maxWidth || line.length < 2) continue;
    const space = line.findLastIndex((a) => a.ch === ' ');
    const cut = space > 0 ? space : line.length - 1;
    lines.push(line.slice(0, cut));
    line = line.slice(space > 0 ? cut + 1 : cut);
    width = line.reduce((sum, a) => sum + a.advance, 0);
  }
  lines.push(line);
  return lines;
}

function toLine(atoms: Atom[]): Line {
  const pieces: Piece[] = [];
  let x = 0;
  let open: TextPiece | null = null; // Text piece the next character can extend
  for (const atom of atoms) {
    const { text } = atom;
    // Scaled text keeps a piece per character: its rounded advances differ from the font's
    if (
      text?.height === 8 &&
      open?.run === atom.run &&
      open.ascent === text.ascent &&
      open.height === 8
    ) {
      open.text += atom.ch;
      open.width += atom.advance;
    } else {
      open = text ? { kind: 'text', x, width: atom.advance, text: atom.ch, run: atom.run, ...text } : null;
      if (open) pieces.push(open);
      else if (atom.glyph)
        pieces.push({ kind: 'glyph', x, width: atom.width!, run: atom.run, glyph: atom.glyph });
    }
    x += atom.advance;
  }
  return { width: x, pieces };
}

/** Lines of the text, each with pieces at x offsets from the line's start. */
export function layoutText(
  runs: McRun[],
  glyphs?: McGlyphs,
  maxWidth?: number,
  charWidth: (ch: string) => number = vanillaCharWidth,
): Line[] {
  return wrap(toAtoms(runs, glyphs, charWidth), maxWidth).map(toLine);
}
