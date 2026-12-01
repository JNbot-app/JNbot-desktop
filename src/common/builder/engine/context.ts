import type { BlueprintEntity } from '../blueprint';
import type { BuildingSpec, FacadeSpec, Side } from '../spec';
import type { StylePack } from '../styles';
import { Grid, type Dir } from './core';
import { inEnvelope, type Vol } from './layout';

export type Facade = Required<Omit<FacadeSpec, 'bays'>> & { bays?: number };

/** A placed door: `outer` are the cells just outside the door leaf. */
export type Door = { vol: Vol; outer: [number, number][]; n: Dir; t: Dir; y: number };

export class Ctx {
  readonly grid = new Grid();
  readonly doors: Door[] = [];
  /** Paintings and other entities, in world coordinates. */
  readonly entities: BlueprintEntity[] = [];
  private readonly hasDoorSpec: boolean;

  constructor(readonly spec: BuildingSpec, readonly style: StylePack, readonly vols: Vol[], readonly seed: number) {
    this.hasDoorSpec = Object.values(spec.facades ?? {}).some((f) => f?.door && f.door !== 'none');
  }

  /** Place a block unless a higher-priority volume owns that space. */
  put(v: Vol, x: number, y: number, z: number, state: string) {
    for (const other of this.vols) {
      if (other !== v && other.priority > v.priority && inEnvelope(other, x, y, z)) return;
    }
    this.grid.set(x, y, z, state);
  }

  facade(v: Vol, side: Side): Facade {
    const f = this.spec.facades ?? {};
    const round = v.shape === 'circle' || v.shape === 'octagon';
    const merged: Facade = {
      window: round ? 'slit' : this.style.window,
      door: 'none',
      shutters: this.style.shutters,
      ...f.default,
      ...f[side],
      ...f[v.id],
      ...f[`${v.id}.${side}`],
    };
    // Without any door in the spec, the first volume gets one on the south side.
    if (!this.hasDoorSpec && v.index === 0 && side === 's') merged.door = 'single';
    return merged;
  }
}
