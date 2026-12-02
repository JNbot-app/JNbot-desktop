/**
 * Block textures for the Builder preview, read from a Minecraft install on this
 * PC. Nothing is bundled: the newest vanilla client jar is unpacked once into a
 * cache folder (block index + the PNGs it uses), which the renderer loads
 * straight from the `jnbot-textures://` scheme, not over IPC.
 */
import { app, net, protocol } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import zlib from 'zlib';
import { pathToFileURL } from 'url';
import { TEXTURE_SCHEME, type BlockFaces, type TextureIndex } from 'common/builder/textures';
import { getMinecraftRoot } from '../minecraft/minecraftPaths';

/** Since 26.x a texture can also be `{ sprite, force_translucent }`. */
type TextureRef = string | { sprite: string };
type Model = { parent?: string; textures?: Record<string, TextureRef>; elements?: { faces?: Record<string, { texture: string; tintindex?: number }> }[] };

const ASSETS = 'assets/minecraft/';
const CACHE_DIR = () => path.join(app.getPath('userData'), 'builder-textures');
const RELEASE = /^\d+\.\d+(\.\d+)?$/;

const compareVersions = (a: string, b: string) => {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
};

/** Newest flattened (1.13+) release jar in any known Minecraft folder. */
function findClientJar(): string | undefined {
  const roots = new Set([
    getMinecraftRoot(app.getPath('appData')),
    path.join(os.homedir(), '.minecraft'),
    getMinecraftRoot(app.getPath('userData')),
  ]);
  const jars: [version: string, jar: string][] = [];
  for (const root of roots) {
    let versions: string[];
    try {
      versions = fs.readdirSync(path.join(root, 'versions'));
    } catch {
      continue;
    }
    for (const v of versions) {
      const jar = path.join(root, 'versions', v, `${v}.jar`);
      if (RELEASE.test(v) && compareVersions(v, '1.13') >= 0 && fs.existsSync(jar)) jars.push([v, jar]);
    }
  }
  return jars.sort((a, b) => compareVersions(b[0], a[0]))[0]?.[1];
}

const stripRef = (ref: string) => ref.replace(/^minecraft:/, '');
const inflateRaw = promisify(zlib.inflateRaw);
const WANTED = /^(blockstates|models\/block|textures\/block)\//;

/**
 * Minimal async reader for the assets we need from a jar: scans the central
 * directory once and inflates entries on demand, so the main thread never
 * blocks on the ~35k-entry client jar.
 */
async function openJar(jar: string) {
  const file = await fs.promises.open(jar, 'r');
  const read = async (length: number, position: number) => {
    const buffer = Buffer.alloc(length);
    await file.read(buffer, 0, length, position);
    return buffer;
  };
  const { size } = await file.stat();
  const tailLength = Math.min(size, 0xffff + 22);
  const tail = await read(tailLength, size - tailLength);
  const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('Not a zip file');
  const dir = await read(tail.readUInt32LE(end + 12), tail.readUInt32LE(end + 16));
  const entries = new Map<string, { method: number; size: number; offset: number }>();
  for (let p = 0; p + 46 <= dir.length && dir.readUInt32LE(p) === 0x02014b50;) {
    const nameLength = dir.readUInt16LE(p + 28);
    const name = dir.toString('latin1', p + 46, p + 46 + nameLength);
    if (name.startsWith(ASSETS) && WANTED.test(name.slice(ASSETS.length))) {
      entries.set(name.slice(ASSETS.length), { method: dir.readUInt16LE(p + 10), size: dir.readUInt32LE(p + 20), offset: dir.readUInt32LE(p + 42) });
    }
    p += 46 + nameLength + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
  }
  return {
    names: [...entries.keys()],
    async get(name: string): Promise<Buffer | undefined> {
      const e = entries.get(name);
      if (!e) return;
      const header = await read(30, e.offset);
      const data = await read(e.size, e.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28));
      return e.method === 8 ? inflateRaw(data) : data;
    },
    close: () => file.close(),
  };
}

/** Unpacks the block index and the textures it uses into a fresh cache folder. */
async function unpack(jar: string, dir: string, key: string) {
  const zip = await openJar(jar);
  try {
    await fs.promises.rm(dir, { recursive: true, force: true });
    await fs.promises.mkdir(dir, { recursive: true });
    const { blocks, used } = await indexJar(zip);
    await Promise.all([...used].map(async (tex) => {
      const data = await zip.get(`textures/block/${tex}.png`);
      if (data) await fs.promises.writeFile(path.join(dir, `${tex}.png`), data);
    }));
    // Written last: its key marks the folder as complete.
    await fs.promises.writeFile(path.join(dir, 'index.json'), JSON.stringify({ key, blocks }));
  } finally {
    await zip.close();
  }
}

async function indexJar(zip: Awaited<ReturnType<typeof openJar>>) {
  const json = async <T>(file: string): Promise<T | undefined> => {
    const data = await zip.get(file);
    return data && JSON.parse(data.toString('utf8'));
  };

  const models = new Map<string, Promise<Model>>();
  /** Model with parent textures merged in and the nearest elements. */
  const model = (ref: string): Promise<Model> => {
    const id = stripRef(ref);
    let m = models.get(id);
    if (!m) {
      m = (async () => {
        const own = (await json<Model>(`models/${id}.json`)) ?? {};
        const parent = own.parent && !own.parent.startsWith('builtin/') ? await model(own.parent) : {};
        return { textures: { ...parent.textures, ...own.textures }, elements: own.elements ?? parent.elements };
      })();
      models.set(id, m);
    }
    return m;
  };

  const used = new Set<string>();
  const faces = async (ref: string): Promise<BlockFaces | undefined> => {
    const { textures = {}, elements = [] } = await model(ref);
    const resolve = (ref?: TextureRef) => {
      let value = typeof ref === 'object' ? ref.sprite : ref;
      for (let i = 0; value?.startsWith('#') && i < 8; i++) {
        const next = textures[value.slice(1)];
        value = typeof next === 'object' ? next.sprite : next;
      }
      const id = value && stripRef(value);
      return id?.startsWith('block/') ? id.slice(6) : undefined;
    };
    const face = (dir: string) => {
      for (const e of elements) {
        const f = e.faces?.[dir];
        const tex = f && resolve(f.texture);
        if (tex) return [tex, f.tintindex !== undefined] as const;
      }
      return undefined;
    };
    const particle = resolve('#particle') ?? resolve(Object.values(textures)[0]);
    const side = face('south') ?? face('east') ?? face('north') ?? face('up');
    const top = face('up') ?? side;
    const bottom = face('down') ?? top;
    const result: BlockFaces = {
      top: top?.[0] ?? particle!, side: side?.[0] ?? particle!, bottom: bottom?.[0] ?? particle!,
    };
    if (!result.side) return;
    const tint = (top?.[1] ? 1 : 0) | (side?.[1] ? 2 : 0) | (bottom?.[1] ? 4 : 0);
    if (tint) result.tint = tint;
    if (textures.cross) result.cross = true;
    used.add(result.top).add(result.side).add(result.bottom);
    return result;
  };

  const blocks: TextureIndex = {};
  await Promise.all(zip.names.map(async (file) => {
    const match = /^blockstates\/(\w+)\.json$/.exec(file);
    if (!match) return;
    try {
      const states = (await json<any>(file))!;
      const pairs: [cond: string[], ref: string][] = states.variants
        ? Object.entries(states.variants).map(([cond, v]) => [cond ? cond.split(',') : [], (Array.isArray(v) ? v[0] : v as { model: string }).model])
        : [[[], (Array.isArray(states.multipart?.[0]?.apply) ? states.multipart[0].apply[0] : states.multipart?.[0]?.apply)?.model]];
      const variants: TextureIndex[string] = [];
      for (const [cond, ref] of pairs) {
        const f = ref && await faces(ref);
        if (!f) continue;
        const same = variants.find(([, other]) => JSON.stringify(other) === JSON.stringify(f));
        if (same) same[0] = same[0].filter((p) => cond.includes(p));
        else variants.push([cond, f]);
      }
      if (variants.length) blocks[match[1]] = variants;
    } catch {
      // A malformed blockstate just falls back to colors.
    }
  }));

  return { blocks, used };
}

let ready: Promise<boolean> | undefined;

/** Makes sure the cache folder matches the newest installed jar; false without one. */
async function ensureCache(): Promise<boolean> {
  const jar = findClientJar();
  if (!jar) return false;
  const { size, mtimeMs } = await fs.promises.stat(jar);
  const key = `${jar}:${size}:${mtimeMs}`;
  const dir = CACHE_DIR();
  try {
    if (JSON.parse(await fs.promises.readFile(path.join(dir, 'index.json'), 'utf8')).key === key) return true;
  } catch {
    // No cache yet.
  }
  await unpack(jar, dir, key);
  return true;
}

/** Call before app ready: lets the renderer fetch the scheme and use its images in WebGL. */
export function registerTextureScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: TEXTURE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  ]);
}

/** Serves `jnbot-textures://block/<file>` from the cache folder. */
export function handleTextureScheme() {
  protocol.handle(TEXTURE_SCHEME, async (request) => {
    ready ??= ensureCache().catch(() => false);
    const file = path.basename(new URL(request.url).pathname);
    if (!(await ready) || !/^[\w.]+$/.test(file)) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(path.join(CACHE_DIR(), file)).toString());
  });
}
