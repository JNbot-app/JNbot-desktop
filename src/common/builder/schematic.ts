/**
 * Schematic files ⇄ Blueprint: Sponge `.schem` (v2/v3, WorldEdit),
 * `.litematic` (Litematica) and vanilla structure `.nbt`.
 */
import { AIR, Blueprint, parseState, stateString, type BlueprintEntity, type Vec3 } from './blueprint';
import { gunzip, gzip, isGzip, nbt, plain, readNbt, writeNbt, type NbtCompound } from './nbt';

/** 1.21.1; WorldEdit and Litematica upgrade older data versions on load. */
const DATA_VERSION = 3955;

export type SchematicFormat = 'schem' | 'litematic';

const withNamespace = (state: string) => (state.includes(':') ? state : `minecraft:${state}`);

// --- Entities (paintings) ------------------------------------------------------

const FACING: Record<NonNullable<BlueprintEntity['facing']>, { v: [number, number]; d2: number; yaw: number }> = {
  south: { v: [0, 1], d2: 0, yaw: 0 },
  west: { v: [-1, 0], d2: 1, yaw: 90 },
  north: { v: [0, -1], d2: 2, yaw: 180 },
  east: { v: [1, 0], d2: 3, yaw: 270 },
};

/** Entity NBT; `pos` is the block the entity hangs in, relative to the schematic. */
function entityNbt(e: BlueprintEntity): NbtCompound {
  const f = FACING[e.facing ?? 'south'];
  const [x, y, z] = e.pos;
  // Paintings sit against the wall behind them (opposite their facing).
  const pos = [x + 0.5 - f.v[0] * 0.46875, y + 0.5, z + 0.5 - f.v[1] * 0.46875];
  const tag: NbtCompound = {
    id: nbt.string(withNamespace(e.id)),
    Pos: nbt.list(pos.map((p) => ({ type: 'double' as const, value: p })), 'double'),
    Rotation: nbt.list([{ type: 'float', value: f.yaw }, { type: 'float', value: 0 }], 'float'),
    facing: nbt.byte(f.d2),
    Facing: nbt.byte(f.d2),
    TileX: nbt.int(x),
    TileY: nbt.int(y),
    TileZ: nbt.int(z),
    block_pos: nbt.intArray(Int32Array.from([x, y, z])),
  };
  if (e.variant) tag.variant = nbt.string(withNamespace(e.variant));
  return tag;
}

function readEntity(data: any, offset: Vec3 = [0, 0, 0]): BlueprintEntity | undefined {
  const id = String(data?.id ?? data?.Id ?? '').replace(/^minecraft:/, '');
  if (id !== 'painting') return undefined;
  const d2 = data.facing ?? data.Facing ?? 0;
  const facing = (Object.keys(FACING) as (keyof typeof FACING)[]).find((k) => FACING[k].d2 === d2) ?? 'south';
  const tile = data.TileX !== undefined ? [data.TileX, data.TileY, data.TileZ] : data.block_pos ? [...data.block_pos] : undefined;
  const pos = (tile ?? (data.Pos as number[]).map(Math.floor)).map((c: number, i: number) => c - offset[i]) as Vec3;
  return { id, pos, facing, variant: data.variant ? String(data.variant).replace(/^minecraft:/, '') : undefined };
}

// --- Sponge .schem -----------------------------------------------------------

function writeVarints(values: Iterable<number>): Int8Array {
  const out: number[] = [];
  for (let v of values) {
    while (v >= 0x80) {
      out.push((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    out.push(v);
  }
  return Int8Array.from(out, (b) => (b << 24) >> 24);
}

function readVarints(data: Int8Array, count: number): Uint16Array {
  const out = new Uint16Array(count);
  let at = 0;
  for (let i = 0; i < count; i++) {
    let value = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = data[at++] & 0xff;
      value |= (byte & 0x7f) << shift;
      shift += 7;
    } while (byte & 0x80);
    out[i] = value;
  }
  return out;
}

const short = (v: number) => nbt.short(v > 0x7fff ? v - 0x10000 : v);

function toSchem(bp: Blueprint): NbtCompound {
  const [w, h, l] = bp.size;
  const palette: NbtCompound = {};
  bp.palette.forEach((state, id) => (palette[withNamespace(state)] = nbt.int(id)));
  return {
    Schematic: nbt.compound({
      Version: nbt.int(3),
      DataVersion: nbt.int(DATA_VERSION),
      Width: short(w),
      Height: short(h),
      Length: short(l),
      Offset: nbt.intArray(new Int32Array(3)),
      Metadata: nbt.compound({ Name: nbt.string(bp.meta.name ?? 'JNbot build') }),
      Blocks: nbt.compound({
        Palette: nbt.compound(palette),
        Data: nbt.byteArray(writeVarints(bp.blocks)),
        BlockEntities: nbt.list([], 'compound'),
      }),
      Entities: nbt.list(bp.entities.map((e) => {
        const data = entityNbt(e);
        return nbt.compound({ Id: data.id, Pos: data.Pos, Data: nbt.compound(data) });
      }), 'compound'),
    }),
  };
}

function fromSchem(root: NbtCompound): Blueprint {
  const schematic = root.Schematic?.type === 'compound' ? root.Schematic.value : root;
  const s = plain(nbt.compound(schematic));
  const size: Vec3 = [s.Width & 0xffff, s.Height & 0xffff, s.Length & 0xffff];
  // v3 nests palette + data under Blocks; v2 keeps them at the top level.
  const palette: Record<string, number> = s.Blocks?.Palette ?? s.Palette;
  const data: Int8Array = s.Blocks?.Data ?? s.BlockData;
  if (!palette || !data) throw new Error('Unsupported .schem file');
  const raw = readVarints(data, size[0] * size[1] * size[2]);
  const bp = remap(size, palette, raw);
  bp.entities = (s.Entities ?? []).flatMap((e: any) => readEntity({ ...e.Data, Id: e.Id }) ?? []);
  return bp;
}

/** Rebuild with an air-first palette from a file palette (state → file id). */
function remap(size: Vec3, filePalette: Record<string, number>, raw: Uint16Array): Blueprint {
  const bp = new Blueprint(size);
  const ids: number[] = [];
  for (const [state, fileId] of Object.entries(filePalette)) {
    const parsed = parseState(state);
    ids[fileId] = bp.stateId(isAirName(parsed.name) ? AIR : stateString(parsed.name, parsed.props));
  }
  for (let i = 0; i < raw.length; i++) bp.blocks[i] = ids[raw[i]] ?? 0;
  return bp;
}

const isAirName = (name: string) => name === 'air' || name === 'cave_air' || name === 'void_air';

// --- Litematica .litematic ---------------------------------------------------

const vec = (x: number, y: number, z: number) =>
  nbt.compound({ x: nbt.int(x), y: nbt.int(y), z: nbt.int(z) });

const bitsFor = (paletteLength: number) => Math.max(2, Math.ceil(Math.log2(paletteLength)));

/** Litematica packs entries tightly across 64-bit longs (LSB first). */
function packLongs(values: Uint16Array, bits: number): BigInt64Array {
  const words = new Uint32Array(Math.ceil((values.length * bits) / 64) * 2);
  for (let i = 0; i < values.length; i++) {
    const bit = i * bits;
    const word = bit >>> 5;
    const offset = bit & 31;
    words[word] |= values[i] << offset;
    if (offset + bits > 32) words[word + 1] |= values[i] >>> (32 - offset);
  }
  const longs = new BigInt64Array(words.length / 2);
  for (let i = 0; i < longs.length; i++) {
    longs[i] = BigInt.asIntN(64, (BigInt(words[i * 2 + 1]) << 32n) | BigInt(words[i * 2]));
  }
  return longs;
}

function unpackLongs(longs: BigInt64Array, bits: number, count: number): Uint16Array {
  const words = new Uint32Array(longs.length * 2);
  for (let i = 0; i < longs.length; i++) {
    const v = BigInt.asUintN(64, longs[i]);
    words[i * 2] = Number(v & 0xffffffffn);
    words[i * 2 + 1] = Number(v >> 32n);
  }
  const mask = (1 << bits) - 1;
  const out = new Uint16Array(count);
  for (let i = 0; i < count; i++) {
    const bit = i * bits;
    const word = bit >>> 5;
    const offset = bit & 31;
    let value = words[word] >>> offset;
    if (offset + bits > 32) value |= words[word + 1] << (32 - offset);
    out[i] = value & mask;
  }
  return out;
}

function toLitematic(bp: Blueprint): NbtCompound {
  const [x, y, z] = bp.size;
  const now = BigInt(Date.now());
  const palette = bp.palette.map((state) => {
    const { name, props } = parseState(state);
    const entry: NbtCompound = { Name: nbt.string(withNamespace(name)) };
    if (Object.keys(props).length) {
      entry.Properties = nbt.compound(
        Object.fromEntries(Object.entries(props).map(([k, v]) => [k, nbt.string(v)])),
      );
    }
    return nbt.compound(entry);
  });
  const name = bp.meta.name ?? 'JNbot build';
  return {
    MinecraftDataVersion: nbt.int(DATA_VERSION),
    Version: nbt.int(6),
    SubVersion: nbt.int(1),
    Metadata: nbt.compound({
      Name: nbt.string(name),
      Author: nbt.string('JNbot'),
      Description: nbt.string(''),
      RegionCount: nbt.int(1),
      TotalBlocks: nbt.int(bp.blockCount),
      TotalVolume: nbt.int(bp.volume),
      EnclosingSize: vec(x, y, z),
      TimeCreated: nbt.long(now),
      TimeModified: nbt.long(now),
    }),
    Regions: nbt.compound({
      [name]: nbt.compound({
        Position: vec(0, 0, 0),
        Size: vec(x, y, z),
        BlockStatePalette: nbt.list(palette, 'compound'),
        BlockStates: nbt.longArray(packLongs(bp.blocks, bitsFor(bp.palette.length))),
        TileEntities: nbt.list([], 'compound'),
        Entities: nbt.list(bp.entities.map((e) => nbt.compound(entityNbt(e))), 'compound'),
        PendingBlockTicks: nbt.list([], 'compound'),
        PendingFluidTicks: nbt.list([], 'compound'),
      }),
    }),
  };
}

function fromLitematic(root: NbtCompound): Blueprint {
  const regions = Object.values(plain(root.Regions) as Record<string, any>).map((r) => {
    const size = [r.Size.x, r.Size.y, r.Size.z];
    const pos = [r.Position.x, r.Position.y, r.Position.z];
    // Negative sizes extend from the position towards negative coordinates.
    const min = pos.map((p, i) => (size[i] < 0 ? p + size[i] + 1 : p));
    const abs = size.map(Math.abs) as Vec3;
    const states: string[] = r.BlockStatePalette.map((e: any) => stateString(e.Name, e.Properties ?? {}));
    const ids = unpackLongs(r.BlockStates, bitsFor(states.length), abs[0] * abs[1] * abs[2]);
    return { min, abs, states, ids, entities: (r.Entities ?? []) as any[] };
  });
  const lo = [0, 1, 2].map((i) => Math.min(...regions.map((r) => r.min[i])));
  const hi = [0, 1, 2].map((i) => Math.max(...regions.map((r) => r.min[i] + r.abs[i])));
  const bp = new Blueprint(hi.map((h, i) => h - lo[i]) as Vec3);
  for (const r of regions) {
    const ids = r.states.map((s) => (isAirName(parseState(s).name) ? 0 : bp.stateId(s)));
    let i = 0;
    for (let y = 0; y < r.abs[1]; y++) {
      for (let z = 0; z < r.abs[2]; z++) {
        for (let x = 0; x < r.abs[0]; x++, i++) {
          const id = ids[r.ids[i]];
          if (id) bp.blocks[bp.index(x + r.min[0] - lo[0], y + r.min[1] - lo[1], z + r.min[2] - lo[2])] = id;
        }
      }
    }
    // Entity positions are relative to the region's position.
    const shift = [0, 1, 2].map((i) => lo[i] - r.min[i]) as Vec3;
    bp.entities.push(...r.entities.flatMap((e) => readEntity(e, shift) ?? []));
  }
  return bp;
}

// --- Vanilla structure .nbt (import only) ------------------------------------

function fromStructure(root: NbtCompound): Blueprint {
  const s = plain(nbt.compound(root));
  const bp = new Blueprint(s.size as Vec3);
  const ids = (s.palette ?? s.palettes?.[0] ?? []).map((e: any) =>
    isAirName(parseState(e.Name).name) ? 0 : bp.stateId(stateString(e.Name, e.Properties ?? {})),
  );
  for (const block of s.blocks) {
    const [x, y, z] = block.pos;
    if (ids[block.state]) bp.blocks[bp.index(x, y, z)] = ids[block.state];
  }
  return bp;
}

// --- Public API --------------------------------------------------------------

export const SCHEMATIC_EXTENSIONS = ['.schem', '.schematic', '.litematic', '.nbt'];

export async function exportSchematic(bp: Blueprint, format: SchematicFormat): Promise<Uint8Array> {
  return gzip(writeNbt(format === 'schem' ? toSchem(bp) : toLitematic(bp)));
}

/** Read any supported schematic file (gzipped or not). */
export async function importSchematic(data: Uint8Array, name?: string): Promise<Blueprint> {
  const root = readNbt(isGzip(data) ? await gunzip(data) : data);
  return decodeRoot(root, name);
}

export function decodeRoot(root: NbtCompound, name?: string): Blueprint {
  let bp: Blueprint;
  if (root.Regions) bp = fromLitematic(root);
  else if (root.Schematic || root.BlockData || root.Blocks) bp = fromSchem(root);
  else if (root.blocks && root.palette) bp = fromStructure(root);
  else if (root.blocks && root.palettes) bp = fromStructure(root);
  else throw new Error('Unknown schematic format (old MCEdit .schematic files are not supported)');
  bp.meta.name = name;
  return bp;
}

/** Exposed for tests: the raw (uncompressed) NBT roots. */
export const encodeRoot = (bp: Blueprint, format: SchematicFormat) =>
  format === 'schem' ? toSchem(bp) : toLitematic(bp);

