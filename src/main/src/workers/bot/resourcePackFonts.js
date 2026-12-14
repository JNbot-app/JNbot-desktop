// Fonts from the server's resource pack, for text that uses custom glyphs (server dialogs).
// The pack is downloaded once into a cache shared by all bots, keyed by its hash. Only the
// glyphs a text uses are resolved; the UI loads their textures on request.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { workerData } = require('worker_threads');
const AdmZip = require('adm-zip');
const { pngAlpha } = require('./pngAlpha');

const MAX_PACK_BYTES = 250 * 1024 * 1024; // Vanilla's limit
const DEFAULT_FONT = 'minecraft:default';
const VANILLA_FONT_TEXTURES = 'assets/minecraft/textures/font/';
// Vanilla's minecraft:include/space, which packs reference but don't ship
const VANILLA_SPACE = { ' ': 4, '\u200C': 0 };
// Resource pack format of each release, to pick a pack's overlays
const PACK_FORMATS = [
  ['1.20.2', 18], ['1.20.3', 22], ['1.20.5', 32], ['1.21', 34], ['1.21.2', 42],
  ['1.21.4', 46], ['1.21.5', 55], ['1.21.6', 63], ['1.21.7', 64], ['1.21.9', 69],
  ['1.21.11', 75], ['26.1', 84], ['26.2', 88], ['26.3', 97],
];

const stripNs = (id) => String(id ?? '').replace(/^minecraft:/, '');
const fontId = (id) => (String(id).includes(':') ? String(id) : `minecraft:${id}`);

function assetPath(id, folder, ext = '') {
  const [ns, file] = fontId(id).split(/:(.*)/s);
  return `assets/${ns}/${folder}/${file}${ext}`;
}

function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

function packFormat(version) {
  let format = 0;
  for (const [release, f] of PACK_FORMATS)
    if (compareVersions(version, release) >= 0) format = f;
  return format;
}

const major = (v) => (Array.isArray(v) ? v[0] : v);
function overlayRange({ formats: f, min_format: min, max_format: max }) {
  if (min != null || max != null) return [major(min) ?? 0, major(max) ?? Infinity];
  if (typeof f === 'number') return [f, f];
  if (Array.isArray(f)) return [f[0], f[1] ?? f[0]];
  if (f && typeof f === 'object')
    return [f.min_inclusive ?? 0, f.max_inclusive ?? Infinity];
  return [1, 0];
}

function parseJson(buffer) {
  try {
    return JSON.parse(buffer.toString('utf8').replace(/^﻿/, ''));
  } catch {
    return null;
  }
}

/** The pack's files, with the overlays for this game version on top. */
function openPack(file, format) {
  const zip = new AdmZip(file);
  const meta = parseJson(zip.getEntry('pack.mcmeta')?.getData() ?? Buffer.alloc(0));
  const dirs = (meta?.overlays?.entries ?? [])
    .filter((entry) => {
      const [min, max] = overlayRange(entry);
      return format >= min && format <= max;
    })
    .map((entry) => `${entry.directory}/`)
    .reverse(); // Later overlays win
  dirs.push('');
  return (name) => {
    for (const dir of dirs) {
      const entry = zip.getEntry(dir + name);
      if (entry && !entry.isDirectory) return entry.getData();
    }
    return null;
  };
}

async function download({ url, hash }, dir, version) {
  const key = /^[0-9a-f]{40}$/i.test(hash ?? '')
    ? hash.toLowerCase()
    : crypto.createHash('sha1').update(url).digest('hex');
  const file = path.join(dir, `${key}.zip`);
  if (fs.existsSync(file)) return { key, file };

  const res = await fetch(url, { headers: { 'User-Agent': `Minecraft Java/${version}` } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (Number(res.headers.get('content-length')) > MAX_PACK_BYTES)
    throw new Error('Resource pack is too large');
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_PACK_BYTES) throw new Error('Resource pack is too large');

  // Other bots may download the same pack at the same time
  await fs.promises.mkdir(dir, { recursive: true });
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  await fs.promises.writeFile(tmp, data);
  await fs.promises.rename(tmp, file);
  return { key, file };
}

/** Font providers of a stack of packs (top first) and the glyphs they draw. */
function createFonts(packs) {
  const fonts = new Map(); // font id -> flattened providers
  const textures = new Map(); // texture path -> { key, width, height, alpha } | null

  function texture(file) {
    if (!textures.has(file)) {
      let found = null;
      for (const pack of packs) {
        const image = pack.read(file);
        const decoded = image && pngAlpha(image);
        if (decoded) {
          found = { key: `${pack.key}/${file}`, ...decoded };
          break;
        }
      }
      textures.set(file, found);
    }
    return textures.get(file);
  }

  /** Vanilla takes a glyph's width from the rightmost non-transparent column of its cell. */
  function opaqueWidth(tex, x, y, w, h) {
    for (let col = w - 1; col >= 0; col--)
      for (let row = 0; row < h; row++) if (tex.alpha[(y + row) * tex.width + x + col]) return col + 1;
    return 0;
  }

  function bitmap(provider) {
    const rows = (provider.chars ?? []).map((row) => [...row]);
    const index = new Map();
    rows.forEach((row, y) =>
      row.forEach((ch, x) => ch !== '\0' && !index.has(ch) && index.set(ch, [x, y])),
    );
    return {
      index,
      columns: rows[0]?.length ?? 0,
      rows: rows.length,
      file: assetPath(provider.file, 'textures'),
      ascent: provider.ascent ?? 0,
      height: provider.height ?? 8,
    };
  }

  function providers(id) {
    id = fontId(id);
    if (fonts.has(id)) return fonts.get(id);
    fonts.set(id, []); // Guards reference cycles
    const list = [];
    for (const pack of packs) {
      const json = parseJson(pack.read(assetPath(id, 'font', '.json')) ?? Buffer.alloc(0));
      for (const provider of json?.providers ?? []) {
        // Filtered providers only show with non-default font options
        if (provider.filter && Object.values(provider.filter).some(Boolean)) continue;
        switch (stripNs(provider.type)) {
          case 'reference':
            list.push(...providers(provider.id));
            break;
          case 'space':
            list.push({ space: provider.advances ?? {} });
            break;
          case 'bitmap':
            if (provider.file && provider.height !== 0) list.push(bitmap(provider));
        }
      }
    }
    if (!list.length && id === 'minecraft:include/space') list.push({ space: VANILLA_SPACE });
    fonts.set(id, list);
    return list;
  }

  /** First provider with the character wins, like vanilla. */
  function glyph(font, ch) {
    for (const provider of providers(font)) {
      if (provider.space) {
        if (ch in provider.space) return { advance: Number(provider.space[ch]) || 0 };
        continue;
      }
      const at = provider.index.get(ch);
      if (!at) continue;
      const { ascent, height } = provider;
      const tex = texture(provider.file);
      // Vanilla's own font sheets aren't in the pack: the UI draws these as text
      if (!tex) {
        if (provider.file.startsWith(VANILLA_FONT_TEXTURES)) return { ascent, height };
        continue;
      }
      const w = Math.floor(tex.width / provider.columns);
      const h = Math.floor(tex.height / provider.rows);
      const x = at[0] * w;
      const y = at[1] * h;
      return { t: tex.key, x, y, w, h, opaque: opaqueWidth(tex, x, y, w, h), ascent, height };
    }
    return undefined;
  }

  return {
    /** @param {Map<string, Set<string>>} chars font id -> characters */
    glyphs(chars) {
      const out = {};
      for (const [font, set] of chars) {
        for (const ch of set) {
          const g = glyph(font, ch);
          if (g) (out[font] ??= {})[ch] = g;
        }
      }
      return out;
    },
    texture(key) {
      const slash = key.indexOf('/');
      const file = key.slice(slash + 1);
      const pack = packs.find((p) => p.key === key.slice(0, slash));
      if (!pack || !/^assets\/[^/]+\/textures\/.+\.png$/.test(file)) return null;
      const data = pack.read(file);
      return data ? `data:image/png;base64,${data.toString('base64')}` : null;
    },
  };
}

/** Resource pack fonts of one bot; follows the packs the server sends. */
function createPackFonts(bot) {
  // Next to the app's other per-device data
  const dataDir = workerData?.paths?.pluginData;
  const dir = dataDir && path.join(path.dirname(dataDir), 'resource-packs');
  let loaded = { id: null, fonts: null };

  async function loadPacks(sources) {
    const format = packFormat(bot.version);
    const packs = [];
    for (const source of [...sources].reverse()) {
      // Newest pack on top
      try {
        const { key, file } = await download(source, dir, bot.version);
        packs.push({ key, read: openPack(file, format) });
      } catch (err) {
        global.log?.(`Could not load resource pack ${source.url}: ${err.message}`, 'warning');
      }
    }
    return createFonts(packs);
  }

  function load() {
    const sources = [...(bot.resourcePacks?.values() ?? [])];
    const id = JSON.stringify(sources);
    if (loaded.id !== id) loaded = { id, fonts: loadPacks(sources) };
    return loaded.fonts;
  }

  return {
    /**
     * Glyphs for the characters of these text runs, by font then character.
     * @returns {Promise<Record<string, Record<string, object>> | null>} null without a pack
     */
    async glyphs(runs) {
      if (!dir || !bot.resourcePacks?.size) return null;
      const chars = new Map();
      for (const run of runs) {
        const font = fontId(run.font ?? DEFAULT_FONT);
        if (!chars.has(font)) chars.set(font, new Set());
        for (const ch of run.text) if (ch !== '\n') chars.get(font).add(ch);
      }
      const glyphs = (await load()).glyphs(chars);
      return Object.keys(glyphs).length ? glyphs : null;
    },
    /** PNG data URIs of glyph textures, by the `t` key of their glyphs. */
    async textures(keys) {
      const fonts = await load();
      return Object.fromEntries(keys.map((key) => [key, fonts.texture(String(key))]));
    },
  };
}

module.exports = { createPackFonts, createFonts, openPack, packFormat };
