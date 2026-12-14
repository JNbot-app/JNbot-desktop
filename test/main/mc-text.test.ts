import type { McGlyphs } from '../../src/common/mcText';
import { layoutText } from '../../src/common/mcText';

const glyphs: McGlyphs = {
  'dialogs:ui': {
    '\uF801': { advance: -1 },
    '\uF818': { advance: 128 },
    // 10 opaque texture pixels; at height 8 of 16 that's 5 GUI pixels
    G: { t: 'pack/sheet.png', x: 0, y: 0, w: 16, h: 16, opaque: 10, ascent: 7, height: 8 },
  },
  'dialogs:dy3': {
    W: { ascent: 4, height: 8 },
    i: { ascent: 4, height: 8 },
    ' ': { advance: 4 },
  },
};

const charWidth = (ch: string) => (ch === 'i' ? 2 : 6);

describe('mc text layout', () => {
  test('glyph, space and text advances', () => {
    const [line] = layoutText(
      [
        { text: 'G\uF801\uF818', font: 'dialogs:ui' },
        { text: 'W i', font: 'dialogs:dy3', bold: true },
      ],
      glyphs,
      undefined,
      charWidth,
    );
    // G: 5 + 1, then -1 and +128, then bold text: W 7, space 5, i 3
    expect(line.width).toBe(6 - 1 + 128 + 7 + 5 + 3);
    expect(line.pieces).toEqual([
      expect.objectContaining({ kind: 'glyph', x: 0, width: 5 }),
      expect.objectContaining({ kind: 'text', x: 133, text: 'W', ascent: 4, height: 8 }),
      expect.objectContaining({ kind: 'text', x: 145, text: 'i' }),
    ]);
  });

  test('text across a space glyph starts a new piece', () => {
    const run = { text: 'a\uF818b', font: 'dialogs:ui' };
    const [line] = layoutText([run], { 'dialogs:ui': { '\uF818': { advance: 128 } } }, undefined, charWidth);
    expect(line.pieces.map((piece) => [piece.x, piece.kind === 'text' && piece.text])).toEqual([
      [0, 'a'],
      [134, 'b'],
    ]);
  });

  test('unknown pack characters take no space', () => {
    const [line] = layoutText([{ text: 'a\u{F37C0}\uE000b' }], glyphs, undefined, charWidth);
    expect(line.width).toBe(12);
  });

  test('wraps at the last space and at newlines', () => {
    const lines = layoutText([{ text: 'aaa bbb ccc\nd' }], glyphs, 50, charWidth);
    expect(lines.map((line) => line.pieces.map((p) => p.kind === 'text' && p.text).join(''))).toEqual([
      'aaa bbb',
      'ccc',
      'd',
    ]);
  });
});
