/**
 * A build as a dense block grid: the one format shared by the architecture
 * engine, imports, the preview, exports and (later) placement.
 *
 * Block states are stored without the `minecraft:` namespace, e.g.
 * `spruce_stairs[facing=north,half=bottom,shape=straight]`.
 */

export type Vec3 = [number, number, number];
export type BlockProps = Record<string, string>;
export type BlockState = { name: string; props: BlockProps };

export type BlueprintMeta = {
  name?: string;
  /** Source spec (JSON) when the build came from the engine. */
  spec?: unknown;
  seed?: number;
};

/** Non-block objects, e.g. paintings. `pos` is the block the entity occupies; `facing` the way it faces. */
export type BlueprintEntity = { id: string; pos: Vec3; facing?: 'north' | 'south' | 'east' | 'west'; variant?: string };

export type BlueprintJson = { size: Vec3; palette: string[]; rle: number[]; entities?: BlueprintEntity[]; meta?: BlueprintMeta };

export const AIR = 'air';

const stripNamespace = (name: string) => name.replace(/^minecraft:/, '');

export function parseState(state: string): BlockState {
  const open = state.indexOf('[');
  if (open < 0) return { name: stripNamespace(state), props: {} };
  const props: BlockProps = {};
  for (const pair of state.slice(open + 1, -1).split(',')) {
    const [key, value] = pair.split('=');
    if (key) props[key] = value;
  }
  return { name: stripNamespace(state.slice(0, open)), props };
}

export function stateString(name: string, props: BlockProps = {}): string {
  const keys = Object.keys(props).sort();
  const base = stripNamespace(name);
  return keys.length ? `${base}[${keys.map((k) => `${k}=${props[k]}`).join(',')}]` : base;
}

export const isAir = (state: string) => state === AIR || state === 'cave_air' || state === 'void_air';

export class Blueprint {
  readonly blocks: Uint16Array;
  readonly palette: string[];
  entities: BlueprintEntity[] = [];
  private readonly lookup = new Map<string, number>();

  constructor(readonly size: Vec3, palette: string[] = [AIR], blocks?: Uint16Array, public meta: BlueprintMeta = {}) {
    // Index 0 is always air, so an empty grid is all air.
    if (palette[0] !== AIR) throw new Error('Blueprint palette must start with air');
    this.palette = [...palette];
    this.palette.forEach((state, i) => this.lookup.set(state, i));
    this.blocks = blocks ?? new Uint16Array(size[0] * size[1] * size[2]);
  }

  get volume() {
    return this.blocks.length;
  }

  /** y-major order (y, then z, then x), the order used by .schem and .litematic. */
  index(x: number, y: number, z: number) {
    return x + z * this.size[0] + y * this.size[0] * this.size[2];
  }

  inBounds(x: number, y: number, z: number) {
    return x >= 0 && y >= 0 && z >= 0 && x < this.size[0] && y < this.size[1] && z < this.size[2];
  }

  get(x: number, y: number, z: number): string {
    return this.inBounds(x, y, z) ? this.palette[this.blocks[this.index(x, y, z)]] : AIR;
  }

  stateId(state: string) {
    let id = this.lookup.get(state);
    if (id === undefined) {
      id = this.palette.length;
      this.palette.push(state);
      this.lookup.set(state, id);
    }
    return id;
  }

  set(x: number, y: number, z: number, state: string) {
    if (this.inBounds(x, y, z)) this.blocks[this.index(x, y, z)] = this.stateId(state);
  }

  forEach(fn: (x: number, y: number, z: number, state: string, id: number) => void) {
    const [sx, sy, sz] = this.size;
    let i = 0;
    for (let y = 0; y < sy; y++) {
      for (let z = 0; z < sz; z++) {
        for (let x = 0; x < sx; x++, i++) {
          const id = this.blocks[i];
          if (id) fn(x, y, z, this.palette[id], id);
        }
      }
    }
  }

  /** Block counts by block name (states merged), most used first. */
  materials(): [string, number][] {
    const perState = new Uint32Array(this.palette.length);
    for (const id of this.blocks) perState[id]++;
    const counts = new Map<string, number>();
    this.palette.forEach((state, id) => {
      if (!id || !perState[id]) return;
      const { name, props } = parseState(state);
      // Two-block-tall blocks are one item.
      const n = props.half === 'upper' && /door$/.test(name) ? 0 : perState[id];
      counts.set(name, (counts.get(name) ?? 0) + n);
    });
    return [...counts].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  }

  get blockCount() {
    let n = 0;
    for (const id of this.blocks) if (id) n++;
    return n;
  }

  toJSON(): BlueprintJson {
    const rle: number[] = [];
    for (let i = 0; i < this.blocks.length;) {
      const id = this.blocks[i];
      let run = 1;
      while (i + run < this.blocks.length && this.blocks[i + run] === id) run++;
      rle.push(run, id);
      i += run;
    }
    return { size: this.size, palette: this.palette, rle, entities: this.entities, meta: this.meta };
  }

  static fromJSON(json: BlueprintJson): Blueprint {
    const blocks = new Uint16Array(json.size[0] * json.size[1] * json.size[2]);
    let at = 0;
    for (let i = 0; i < json.rle.length; i += 2) {
      blocks.fill(json.rle[i + 1], at, at + json.rle[i]);
      at += json.rle[i];
    }
    const bp = new Blueprint(json.size, json.palette, blocks, json.meta);
    bp.entities = json.entities ?? [];
    return bp;
  }
}
