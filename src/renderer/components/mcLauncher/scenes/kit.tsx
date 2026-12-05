import React, { createContext, useContext } from 'react';

/*
 * Building blocks for the pixel-art worlds. Every scene draws in a 1400×880 box
 * (bottom-anchored, so keep the interesting parts in the lower two thirds).
 * Colours here are artwork, not UI colours.
 */

export const W = 1400;
export const H = 880;
export const B = 16;

/** `dream` worlds are made up: no clock, weather or seasons. */
export type Realm = 'overworld' | 'underground' | 'nether' | 'end' | 'dream';
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

/** Where bots can stand: one ground height per `step` pixels; heights at or below H are no ground. */
export type Walk = { h: number[]; step: number };

export type SceneContext = {
  rand: () => number;
  animated: boolean;
  /** Marks the ground bots walk on, and hands the heights back. */
  walk: (h: number[], step?: number) => number[];
};

export type SceneDef = {
  id: string;
  name: string;
  realm: Realm;
  /** Daytime sky, top to bottom. */
  sky: [string, string];
  /** Open sky with a sun here: it follows the clock in simple mode. */
  sun?: { x: number; y: number; size: number; color: string };
  /** Grass and leaves follow the seasons. */
  seasonal?: boolean;
  /** Rain falls as snow, or not at all. */
  climate?: 'cold' | 'dry';
  draw: (ctx: SceneContext) => React.ReactNode;
};

/** Seeded random numbers, so a seed always draws the same world. */
export const seeded = (text: string) => {
  let a = [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761), 1779033703);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const range = (n: number) => Array.from({ length: n }, (_, i) => i);
export const pick = <T,>(rand: () => number, list: T[]) => list[Math.floor(rand() * list.length)];
export const snap = (n: number) => Math.round(n / B) * B;

/** Mix two #rrggbb colours; t = 0 gives `a`. */
export const mix = (a: string, b: string, t: number) => {
  const p = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2]
    .map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t).toString(16).padStart(2, '0'))
    .join('')}`;
};

/** Heights of a blocky ridge, one per `step` pixels. */
export const ridge = (rand: () => number, base: number, amp: number, step = 32) => {
  const p1 = rand() * 9;
  const p2 = rand() * 9;
  return range(Math.ceil(W / step) + 1).map(
    (i) => base - snap((Math.sin(i * step * 0.004 + p1) + 0.5 * Math.sin(i * step * 0.013 + p2)) * amp),
  );
};

export const at = (h: number[], x: number, step = 32) => h[Math.max(0, Math.min(h.length - 1, Math.floor(x / step)))];

/** The season the scene is drawn in; only seasonal scenes provide one. */
export const SeasonContext = createContext<Season>('summer');

export const Land = ({ h, step = 32, fill, top = false, y = 0 }: { h: number[]; step?: number; fill: string; top?: boolean; y?: number }) => (
  <polygon
    fill={fill}
    points={h
      .flatMap((v, i) => [`${i * step},${v + y}`, `${(i + 1) * step},${v + y}`])
      .concat(top ? [`${W},0`, '0,0'] : [`${W},${H}`, `0,${H}`])
      .join(' ')}
  />
);

/** Grass (or any surface) with a darker layer just under it; grass snows over in winter. */
export const Ground = ({ h, top, under, step = 32 }: { h: number[]; top: string; under: string; step?: number }) => {
  const season = useContext(SeasonContext);
  const surface = season === 'winter' ? '#eef3f7' : season === 'autumn' ? mix(top, '#b09a3a', 0.45) : top;
  return (
    <>
      <Land h={h} step={step} fill={surface} />
      <Land h={h} step={step} fill={under} y={B} />
      {season === 'winter' && <Land h={h} step={step} fill="#c8d4de" y={B / 2} />}
    </>
  );
};

export const Stars = ({ rand, n, color = '#ffffff', maxY = 420 }: { rand: () => number; n: number; color?: string; maxY?: number }) => (
  <>
    {range(n).map((i) => (
      <rect key={i} x={snap(rand() * W)} y={rand() * maxY} width={4} height={4} fill={color} opacity={0.3 + rand() * 0.6} />
    ))}
  </>
);

/** Small animated bits (petals, embers, bubbles…). */
export const Particles = ({
  ctx,
  n,
  colors,
  kind,
  size = 6,
  area = [0, 0, W, H],
}: {
  ctx: SceneContext;
  n: number;
  colors: string[];
  kind: 'fall' | 'rise' | 'blink' | 'drift';
  size?: number;
  area?: [number, number, number, number];
}) => {
  if (!ctx.animated && kind !== 'blink') return null;
  const [x0, y0, x1, y1] = area;
  return (
    <>
      {range(n).map((i) => (
        <rect
          key={i}
          className={ctx.animated ? `jn-${kind}` : undefined}
          x={x0 + ctx.rand() * (x1 - x0)}
          y={y0 + ctx.rand() * (y1 - y0)}
          width={size}
          height={size}
          fill={pick(ctx.rand, colors)}
          style={{ animationDelay: `${-ctx.rand() * 12}s`, animationDuration: `${8 + ctx.rand() * 8}s` }}
        />
      ))}
    </>
  );
};

const AUTUMN = ['#b8562a', '#d88a2a'];

/** A blocky tree; leaves turn in autumn, blossom in spring and carry snow in winter. */
export const Tree = ({ x, y, trunk, leaves, h = 64, w = 80 }: { x: number; y: number; trunk: string; leaves: string[]; h?: number; w?: number }) => {
  const season = useContext(SeasonContext);
  const [low, high = low] = season === 'autumn' ? AUTUMN : leaves;
  return (
    <g>
      <rect x={x - 8} y={y - h} width={16} height={h} fill={trunk} />
      <rect x={x - w / 2} y={y - h - 32} width={w} height={40} fill={low} />
      <rect x={x - w / 2 + 16} y={y - h - 56} width={w - 32} height={24} fill={high} />
      {season === 'winter' && (
        <>
          <rect x={x - w / 2 + 16} y={y - h - 56} width={w - 32} height={8} fill="#f4f8fb" />
          <rect x={x - w / 2} y={y - h - 32} width={16} height={6} fill="#f4f8fb" />
          <rect x={x + w / 2 - 16} y={y - h - 32} width={16} height={6} fill="#f4f8fb" />
        </>
      )}
      {season === 'spring' &&
        [0.2, 0.55, 0.8].map((f, i) => (
          <rect key={f} x={x - w / 2 + snap(f * w) - 4} y={y - h - (i === 1 ? 48 : 24)} width={8} height={8} fill={i === 1 ? '#fbe4ef' : '#f2a6c8'} />
        ))}
    </g>
  );
};

/**
 * Blocky clouds drifting across an open sky, each its own shape, size and
 * pace: far ones small, faint and slow. Rain makes them grey and adds a few.
 */
export const Clouds = ({ seed, animated, rain }: { seed: string; animated: boolean; rain?: boolean }) => {
  const rand = seeded(`${seed}|clouds`);
  const n = 5 + Math.floor(rand() * 3) + (rain ? 3 : 0);
  return (
    <g>
      {range(n).map((i) => {
        const near = rand();
        const s = 0.45 + near * 0.75;
        const w = snap((96 + rand() * 176) * s);
        const h = Math.max(B, snap(28 * s));
        const top = snap(w * (0.35 + rand() * 0.35));
        const topX = snap(rand() * (w - top));
        const bump = rand() < 0.55 ? snap(top * (0.4 + rand() * 0.3)) : 0;
        const y = snap(110 + rand() * 300);
        const x = rand() * W;
        const fill = rain ? '#c4cad4' : '#ffffff';
        const shade = rain ? '#aab2be' : '#e4ecf4';
        const travel = W + w + 160;
        return (
          <g
            key={i}
            opacity={0.45 + near * 0.45}
            transform={animated ? undefined : `translate(${x} 0)`}
            className={animated ? 'jn-cloud' : undefined}
            style={
              animated
                ? ({
                    '--travel': `${travel}px`,
                    animationDuration: `${Math.round(520 - near * 320)}s`,
                    animationDelay: `${(-(x + w + 80) / travel) * (520 - near * 320)}s`,
                  } as React.CSSProperties)
                : undefined
            }
          >
            <g transform={animated ? `translate(${-w - 80} 0)` : undefined}>
              <rect x={0} y={y} width={w} height={h} fill={fill} />
              <rect x={B} y={y + h - B / 2} width={w - 2 * B} height={B / 2} fill={shade} />
              <rect x={topX} y={y - h} width={top} height={h} fill={fill} />
              {bump > 0 && <rect x={topX + snap((top - bump) * rand())} y={y - h - B} width={bump} height={B} fill={fill} />}
            </g>
          </g>
        );
      })}
    </g>
  );
};

/** Island with a grass top and a stepped rocky underside. */
export const Island = ({ x, y, w, grass, dirt, rock }: { x: number; y: number; w: number; grass: string; dirt: string; rock: string }) => {
  const season = useContext(SeasonContext);
  return (
    <g>
      <rect x={x} y={y} width={w} height={B} fill={season === 'winter' ? '#eef3f7' : grass} />
      <rect x={x} y={y + B} width={w} height={B} fill={dirt} />
      {range(Math.floor(w / 2 / B)).map((i) => (
        <rect key={i} x={x + (i + 1) * B} y={y + 2 * B + i * B} width={w - (i + 1) * 2 * B} height={B} fill={i % 3 === 2 ? dirt : rock} />
      ))}
    </g>
  );
};

/** Ground heights for flat platforms (islands), with no ground elsewhere. */
export const platforms = (spans: [x: number, w: number, y: number][], step = 32) =>
  range(Math.ceil(W / step) + 1).map((i) => {
    const x = i * step + step / 2;
    return spans.find(([sx, w]) => x >= sx && x < sx + w)?.[2] ?? H + 100;
  });
