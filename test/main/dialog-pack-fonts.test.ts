import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import AdmZip from 'adm-zip';

const nbt = require('prismarine-nbt');
const mc = require('minecraft-protocol');
const { toRuns } = require('../../src/main/src/workers/bot/textRuns');
const {
  createFonts,
  openPack,
  packFormat,
} = require('../../src/main/src/workers/bot/resourcePackFonts');

/**
 * RGBA PNG whose cells (`cell` pixels wide) have `ink` opaque columns. Its zlib checksum is
 * wrong, like in some server packs: the game ignores it.
 */
function png(width: number, height: number, cell = width, ink = cell) {
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, body, Buffer.alloc(4)]); // CRCs aren't checked either
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (x % cell < ink) raw[y * (width * 4 + 1) + 1 + x * 4 + 3] = 255;
  const idat = zlib.deflateSync(raw);
  idat.writeUInt32BE(0, idat.length - 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function writePack(files: Record<string, Buffer | object>) {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(files))
    zip.addFile(name, Buffer.isBuffer(content) ? content : Buffer.from(JSON.stringify(content)));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pack-')), 'pack.zip');
  zip.writeZip(file);
  return file;
}

describe('NBT strings', () => {
  // Pack glyphs live in plane 15; Java writes them as two 3-byte surrogates
  const text = 'a\u{F37C0}b\0c\uF801é';

  test('decode modified UTF-8 from packets', () => {
    const serializer = mc.createSerializer({ state: 'play', isServer: true, version: '1.21.11' });
    const deserializer = mc.createDeserializer({ state: 'play', isServer: false, version: '1.21.11' });
    const buffer = serializer.proto.createPacketBuffer('anonymousNbt', nbt.comp({ t: nbt.string(text) }));
    expect(buffer.includes(Buffer.from('edae8dedbf80', 'hex'))).toBe(true);
    expect(buffer.includes(Buffer.from('c080', 'hex'))).toBe(true);
    expect(deserializer.proto.parsePacketBuffer('anonymousNbt', buffer).data.value.t.value).toBe(text);
  });

  test('round trip NBT files', async () => {
    const { parsed } = await nbt.parse(nbt.writeUncompressed(nbt.comp({ t: nbt.string(text) })));
    expect(parsed.value.t.value).toBe(text);
  });
});

describe('text runs', () => {
  const runs = (component: unknown, language = {}) => {
    const clicks: unknown[] = [];
    return { runs: toRuns(component, { language, onClick: (e: unknown) => clicks.push(e) - 1 }), clicks };
  };

  test('keep font, shadow and inherited style', () => {
    const { runs: result } = runs({
      text: '',
      color: 'gray',
      font: 'dialogs:dy0',
      extra: [
        { text: 'Press ' },
        { keybind: 'key.advancements', color: 'white' },
        { text: 'A', bold: 1, shadow_color: -16777216, strikethrough: 0 },
        { text: 'B', shadow_color: 0, font: 'ui' },
      ],
    });
    expect(result).toEqual([
      { text: 'Press ', font: 'dialogs:dy0', color: '#AAAAAA' },
      { text: 'L', font: 'dialogs:dy0', color: '#FFFFFF' },
      { text: 'A', font: 'dialogs:dy0', color: '#AAAAAA', shadow: 'rgba(0, 0, 0, 1)', bold: true },
      { text: 'B', font: 'minecraft:ui', color: '#AAAAAA', shadow: null },
    ]);
  });

  test('register custom clicks and keep client ones', () => {
    const custom = { action: 'custom', id: 'grizzly:menu', payload: { c: 'size:half' } };
    const { runs: result, clicks } = runs([
      { text: 'X', click_event: custom },
      { text: 'Y', clickEvent: { action: 'run_command', value: '/spawn' } },
    ]);
    expect(result).toEqual([
      { text: 'X', click: { action: 'custom', value: '0' } },
      { text: 'Y', click: { action: 'run_command', value: '/spawn' } },
    ]);
    expect(clicks).toEqual([custom]);
  });

  test('translate arguments and legacy codes', () => {
    const { runs: result } = runs(
      { translate: 'chat.type.text', with: ['Bob', { text: 'hi', color: 'red' }], extra: ['§aGo§lNow'] },
      { 'chat.type.text': '<%s> %2$s' },
    );
    expect(result).toEqual([
      { text: '<Bob> ' },
      { text: 'hi', color: '#FF5555' },
      { text: 'Go', color: '#55FF55' },
      { text: 'Now', color: '#55FF55', bold: true },
    ]);
  });
});

describe('resource pack fonts', () => {
  const glyph = '\u{F37C0}';
  const file = writePack({
    'pack.mcmeta': { pack: { pack_format: 34 }, overlays: { entries: [{ formats: [70, 80], directory: 'o_75' }, { formats: 99, directory: 'o_99' }] } },
    'assets/dialogs/font/ui.json': {
      providers: [
        { type: 'reference', id: 'minecraft:include/space' },
        { type: 'space', advances: { '\uF801': -1 } },
        { type: 'bitmap', file: 'dialogs:sheet.png', height: 16, ascent: 11, chars: [`a${glyph}`, '\0b'] },
        { type: 'bitmap', file: 'minecraft:font/ascii.png', ascent: 4, chars: ['c'] },
        { type: 'bitmap', file: 'dialogs:missing.png', ascent: 4, chars: ['d'] },
        { type: 'reference', id: 'dialogs:ui' },
      ],
    },
    'assets/dialogs/textures/sheet.png': png(64, 32),
    'o_75/assets/dialogs/textures/sheet.png': png(128, 64, 64, 40),
  });

  test('resolve glyphs across providers and overlays', () => {
    const fonts = createFonts([{ key: 'abc', read: openPack(file, packFormat('1.21.11')) }]);
    const glyphs = fonts.glyphs(new Map([['dialogs:ui', new Set([' ', '\uF801', glyph, 'b', 'c', 'd', 'z'])]]));
    expect(glyphs).toEqual({
      'dialogs:ui': {
        ' ': { advance: 4 },
        '\uF801': { advance: -1 },
        [glyph]: { t: 'abc/assets/dialogs/textures/sheet.png', x: 64, y: 0, w: 64, h: 32, opaque: 40, ascent: 11, height: 16 },
        b: { t: 'abc/assets/dialogs/textures/sheet.png', x: 64, y: 32, w: 64, h: 32, opaque: 40, ascent: 11, height: 16 },
        c: { ascent: 4, height: 8 },
      },
    });
    expect(fonts.texture('abc/assets/dialogs/textures/sheet.png')).toMatch(/^data:image\/png;base64,/);
    expect(fonts.texture('abc/pack.mcmeta')).toBeNull();
  });

  test('use the base files outside an overlay range', () => {
    const fonts = createFonts([{ key: 'abc', read: openPack(file, packFormat('1.21')) }]);
    expect(fonts.glyphs(new Map([['dialogs:ui', new Set([glyph])]]))['dialogs:ui'][glyph]).toMatchObject({ x: 32, w: 32, h: 16 });
  });
});
