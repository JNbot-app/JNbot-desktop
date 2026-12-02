/**
 * Minimal big-endian (Java edition) NBT codec without Node APIs, so schematic
 * import/export works in the renderer and on mobile. Values are typed nodes so
 * a round trip keeps the exact tag types.
 */

export type NbtTag =
  | { type: 'byte' | 'short' | 'int' | 'float' | 'double'; value: number }
  | { type: 'long'; value: bigint }
  | { type: 'string'; value: string }
  | { type: 'byteArray'; value: Int8Array }
  | { type: 'intArray'; value: Int32Array }
  | { type: 'longArray'; value: BigInt64Array }
  | { type: 'list'; value: NbtTag[]; itemType?: NbtType }
  | { type: 'compound'; value: NbtCompound };

export type NbtCompound = { [key: string]: NbtTag };
export type NbtType = NbtTag['type'];

const IDS: Record<NbtType, number> = {
  byte: 1, short: 2, int: 3, long: 4, float: 5, double: 6, byteArray: 7,
  string: 8, list: 9, compound: 10, intArray: 11, longArray: 12,
};
const TYPES = Object.fromEntries(Object.entries(IDS).map(([k, v]) => [v, k])) as Record<number, NbtType>;

export const nbt = {
  byte: (value: number): NbtTag => ({ type: 'byte', value }),
  short: (value: number): NbtTag => ({ type: 'short', value }),
  int: (value: number): NbtTag => ({ type: 'int', value }),
  long: (value: bigint): NbtTag => ({ type: 'long', value }),
  string: (value: string): NbtTag => ({ type: 'string', value }),
  byteArray: (value: Int8Array): NbtTag => ({ type: 'byteArray', value }),
  intArray: (value: Int32Array): NbtTag => ({ type: 'intArray', value }),
  longArray: (value: BigInt64Array): NbtTag => ({ type: 'longArray', value }),
  list: (value: NbtTag[], itemType?: NbtType): NbtTag => ({ type: 'list', value, itemType }),
  compound: (value: NbtCompound): NbtTag => ({ type: 'compound', value }),
};

class Writer {
  private buf = new Uint8Array(1 << 16);
  private view = new DataView(this.buf.buffer);
  length = 0;

  private ensure(n: number) {
    if (this.length + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.length + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  u8(v: number) { this.ensure(1); this.view.setInt8(this.length, v); this.length += 1; }
  i16(v: number) { this.ensure(2); this.view.setInt16(this.length, v); this.length += 2; }
  i32(v: number) { this.ensure(4); this.view.setInt32(this.length, v); this.length += 4; }
  i64(v: bigint) { this.ensure(8); this.view.setBigInt64(this.length, v); this.length += 8; }
  f32(v: number) { this.ensure(4); this.view.setFloat32(this.length, v); this.length += 4; }
  f64(v: number) { this.ensure(8); this.view.setFloat64(this.length, v); this.length += 8; }
  str(v: string) {
    const bytes = new TextEncoder().encode(v);
    this.ensure(2 + bytes.length);
    this.view.setUint16(this.length, bytes.length);
    this.buf.set(bytes, this.length + 2);
    this.length += 2 + bytes.length;
  }
  bytes() { return this.buf.slice(0, this.length); }
}

function writePayload(w: Writer, tag: NbtTag) {
  switch (tag.type) {
    case 'byte': return w.u8(tag.value);
    case 'short': return w.i16(tag.value);
    case 'int': return w.i32(tag.value);
    case 'long': return w.i64(tag.value);
    case 'float': return w.f32(tag.value);
    case 'double': return w.f64(tag.value);
    case 'string': return w.str(tag.value);
    case 'byteArray':
      w.i32(tag.value.length);
      for (const v of tag.value) w.u8(v);
      return;
    case 'intArray':
      w.i32(tag.value.length);
      for (const v of tag.value) w.i32(v);
      return;
    case 'longArray':
      w.i32(tag.value.length);
      for (const v of tag.value) w.i64(v);
      return;
    case 'list': {
      const itemType = tag.value[0]?.type ?? tag.itemType;
      w.u8(itemType ? IDS[itemType] : 0);
      w.i32(tag.value.length);
      for (const item of tag.value) writePayload(w, item);
      return;
    }
    case 'compound':
      for (const [key, child] of Object.entries(tag.value)) {
        w.u8(IDS[child.type]);
        w.str(key);
        writePayload(w, child);
      }
      w.u8(0);
  }
}

/** Encode an uncompressed NBT file with a root compound. */
export function writeNbt(root: NbtCompound, name = ''): Uint8Array {
  const w = new Writer();
  w.u8(IDS.compound);
  w.str(name);
  writePayload(w, nbt.compound(root));
  return w.bytes();
}

/** Decode an uncompressed NBT file; returns the root compound. */
export function readNbt(data: Uint8Array): NbtCompound {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const decoder = new TextDecoder();
  let at = 0;
  const str = () => {
    const len = view.getUint16(at);
    const value = decoder.decode(data.subarray(at + 2, at + 2 + len));
    at += 2 + len;
    return value;
  };
  const read = (type: NbtType): NbtTag => {
    switch (type) {
      case 'byte': return { type, value: view.getInt8((at += 1) - 1) };
      case 'short': return { type, value: view.getInt16((at += 2) - 2) };
      case 'int': return { type, value: view.getInt32((at += 4) - 4) };
      case 'long': return { type, value: view.getBigInt64((at += 8) - 8) };
      case 'float': return { type, value: view.getFloat32((at += 4) - 4) };
      case 'double': return { type, value: view.getFloat64((at += 8) - 8) };
      case 'string': return { type, value: str() };
      case 'byteArray': {
        const len = view.getInt32(at);
        at += 4;
        const value = new Int8Array(data.buffer.slice(data.byteOffset + at, data.byteOffset + at + len));
        at += len;
        return { type, value };
      }
      case 'intArray': {
        const len = view.getInt32(at);
        at += 4;
        const value = new Int32Array(len);
        for (let i = 0; i < len; i++, at += 4) value[i] = view.getInt32(at);
        return { type, value };
      }
      case 'longArray': {
        const len = view.getInt32(at);
        at += 4;
        const value = new BigInt64Array(len);
        for (let i = 0; i < len; i++, at += 8) value[i] = view.getBigInt64(at);
        return { type, value };
      }
      case 'list': {
        const itemId = view.getInt8(at);
        const len = view.getInt32(at + 1);
        at += 5;
        const value: NbtTag[] = [];
        for (let i = 0; i < len; i++) value.push(read(TYPES[itemId]));
        return { type, value, itemType: TYPES[itemId] };
      }
      case 'compound': {
        const value: NbtCompound = {};
        for (;;) {
          const id = view.getInt8(at);
          at += 1;
          if (id === 0) break;
          const key = str();
          value[key] = read(TYPES[id]);
        }
        return { type, value };
      }
    }
  };
  if (view.getInt8(0) !== IDS.compound) throw new Error('Not an NBT file');
  at = 1;
  str();
  return (read('compound') as Extract<NbtTag, { type: 'compound' }>).value;
}

/** Plain JS view of a tag (numbers, strings, arrays, objects); longs stay bigint. */
export function plain(tag: NbtTag | undefined): any {
  if (!tag) return undefined;
  if (tag.type === 'list') return tag.value.map(plain);
  if (tag.type === 'compound') {
    return Object.fromEntries(Object.entries(tag.value).map(([k, v]) => [k, plain(v)]));
  }
  return tag.value;
}

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export const gzip = (data: Uint8Array) => pipe(data, new CompressionStream('gzip'));
export const gunzip = (data: Uint8Array) => pipe(data, new DecompressionStream('gzip'));
export const isGzip = (data: Uint8Array) => data[0] === 0x1f && data[1] === 0x8b;
