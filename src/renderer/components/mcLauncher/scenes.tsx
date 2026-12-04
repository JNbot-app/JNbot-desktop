import React from 'react';

/*
 * Pixel-art worlds behind the launcher, one per Minecraft update. Every scene
 * draws in a 1400×880 box (bottom-anchored, so keep the interesting parts in
 * the lower two thirds). Colours here are artwork, not UI colours.
 */

export const W = 1400;
export const H = 880;
const B = 16;

export type SceneContext = { rand: () => number; animated: boolean };
export type SceneDef = { sky: [string, string]; draw: (ctx: SceneContext) => React.ReactNode };

/** Seeded random numbers, so a version always draws the same world. */
export const seeded = (text: string) => {
  let a = [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761), 1779033703);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const pick = <T,>(rand: () => number, list: T[]) => list[Math.floor(rand() * list.length)];
const snap = (n: number) => Math.round(n / B) * B;

/** Heights of a blocky ridge, one per `step` pixels. */
const ridge = (rand: () => number, base: number, amp: number, step = 32) => {
  const p1 = rand() * 9;
  const p2 = rand() * 9;
  return range(Math.ceil(W / step) + 1).map(
    (i) => base - snap((Math.sin(i * step * 0.004 + p1) + 0.5 * Math.sin(i * step * 0.013 + p2)) * amp),
  );
};

const Land = ({ h, step = 32, fill, top = false, y = 0 }: { h: number[]; step?: number; fill: string; top?: boolean; y?: number }) => (
  <polygon
    fill={fill}
    points={h
      .flatMap((v, i) => [`${i * step},${v + y}`, `${(i + 1) * step},${v + y}`])
      .concat(top ? [`${W},0`, '0,0'] : [`${W},${H}`, `0,${H}`])
      .join(' ')}
  />
);

/** Grass (or any surface) with a darker layer just under it. */
const Ground = ({ h, top, under, step = 32 }: { h: number[]; top: string; under: string; step?: number }) => (
  <>
    <Land h={h} step={step} fill={top} />
    <Land h={h} step={step} fill={under} y={B} />
  </>
);

const at = (h: number[], x: number, step = 32) => h[Math.max(0, Math.min(h.length - 1, Math.floor(x / step)))];

const Stars = ({ rand, n, color = '#ffffff', maxY = 420 }: { rand: () => number; n: number; color?: string; maxY?: number }) => (
  <>
    {range(n).map((i) => (
      <rect key={i} x={snap(rand() * W)} y={rand() * maxY} width={4} height={4} fill={color} opacity={0.3 + rand() * 0.6} />
    ))}
  </>
);

/** Small animated bits (petals, embers, bubbles…). */
const Particles = ({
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

const Tree = ({ x, y, trunk, leaves, h = 64, w = 80 }: { x: number; y: number; trunk: string; leaves: string[]; h?: number; w?: number }) => (
  <g>
    <rect x={x - 8} y={y - h} width={16} height={h} fill={trunk} />
    <rect x={x - w / 2} y={y - h - 32} width={w} height={40} fill={leaves[0]} />
    <rect x={x - w / 2 + 16} y={y - h - 56} width={w - 32} height={24} fill={leaves[1] ?? leaves[0]} />
  </g>
);

const BlockyCloud = ({ x, y, fill, opacity = 1, s = 1 }: { x: number; y: number; fill: string; opacity?: number; s?: number }) => (
  <g fill={fill} opacity={opacity}>
    <rect x={x} y={y} width={160 * s} height={32 * s} />
    <rect x={x + 32 * s} y={y - 24 * s} width={80 * s} height={24 * s} />
  </g>
);

/** Island with a grass top and a stepped rocky underside. */
const Island = ({ x, y, w, grass, dirt, rock }: { x: number; y: number; w: number; grass: string; dirt: string; rock: string }) => (
  <g>
    <rect x={x} y={y} width={w} height={B} fill={grass} />
    <rect x={x} y={y + B} width={w} height={B} fill={dirt} />
    {range(Math.floor(w / 2 / B)).map((i) => (
      <rect key={i} x={x + (i + 1) * B} y={y + 2 * B + i * B} width={w - (i + 1) * 2 * B} height={B} fill={i % 3 === 2 ? dirt : rock} />
    ))}
  </g>
);

/* ---------- Worlds ---------- */

const skyIslands: SceneDef = {
  sky: ['#2f6aa8', '#a6d0ec'],
  draw: (ctx) => (
    <>
      <rect x={1060} y={180} width={80} height={80} fill="#fff4c4" />
      <BlockyCloud x={140} y={250} fill="#ffffff" opacity={0.5} />
      <BlockyCloud x={760} y={190} fill="#ffffff" opacity={0.4} s={0.7} />
      <Land h={ridge(ctx.rand, 700, 20)} fill="#d6e6f4" />
      <Land h={ridge(ctx.rand, 760, 16)} fill="#eef5fb" />
      <Island x={180} y={430} w={352} grass="#5fae3e" dirt="#7a5232" rock="#7c7f88" />
      <rect x={496} y={462} width={16} height={300} fill="#8fc8f0" opacity={0.75} />
      <Tree x={260} y={430} trunk="#6a4a2a" leaves={['#3f8a2e', '#4f9e38']} />
      <Tree x={420} y={430} trunk="#6a4a2a" leaves={['#3f8a2e', '#4f9e38']} h={48} />
      <Island x={880} y={350} w={208} grass="#5fae3e" dirt="#7a5232" rock="#7c7f88" />
      <Tree x={980} y={350} trunk="#6a4a2a" leaves={['#3f8a2e', '#4f9e38']} h={56} w={96} />
      <g opacity={0.6}>
        <Island x={640} y={270} w={96} grass="#5fae3e" dirt="#7a5232" rock="#7c7f88" />
      </g>
      {/* A friendly ghast drifting by. */}
      <g className={ctx.animated ? 'jn-float' : undefined}>
        <rect x={1150} y={420} width={96} height={96} fill="#f4f2ee" />
        <rect x={1150} y={432} width={96} height={16} fill="#6b4a32" />
        <rect x={1166} y={432} width={24} height={16} fill="#8ac8e8" />
        <rect x={1206} y={432} width={24} height={16} fill="#8ac8e8" />
        {range(4).map((i) => (
          <rect key={i} x={1158 + i * 22} y={516} width={8} height={32 + (i % 2) * 16} fill="#e6e2dc" />
        ))}
      </g>
    </>
  ),
};

const copperAge: SceneDef = {
  sky: ['#2c1a1a', '#e48a4c'],
  draw: (ctx) => {
    const hills = ridge(ctx.rand, 720, 24);
    const ground = at(hills, 900);
    const copper = ['#c8703c', '#b8643a', '#a86a4a', '#6aa088', '#4f9e8a'];
    return (
      <>
        <rect x={300} y={380} width={112} height={112} fill="#ffcf80" opacity={0.9} />
        <Land h={ridge(ctx.rand, 560, 40, 64)} step={64} fill="#8a4a32" />
        <Land h={ridge(ctx.rand, 630, 30, 48)} step={48} fill="#6a3826" />
        {/* Copper tower, oxidising from the bottom up. */}
        {range(14).map((row) =>
          range(6).map((col) => (
            <rect
              key={`${row}-${col}`}
              x={852 + col * B}
              y={ground - (row + 1) * B}
              width={B}
              height={B}
              fill={copper[Math.min(4, Math.floor((14 - row) / 3.2 + ctx.rand() * 1.4))]}
            />
          )),
        )}
        {range(5).map((i) => (
          <rect key={i} x={836 + i * B} y={ground - 15 * B - i * B} width={128 - i * 2 * B} height={B} fill={i % 2 ? '#4f9e8a' : '#5aa892'} />
        ))}
        <rect x={892} y={ground - 22 * B} width={8} height={96} fill="#d88a50" />
        <rect className={ctx.animated ? 'jn-blink' : undefined} x={884} y={ground - 9 * B} width={32} height={32} fill="#ffd27a" />
        <Ground h={hills} top="#7a8a3a" under="#5a3e26" />
        {[180, 560, 1180].map((x) => (
          <Tree key={x} x={x} y={at(hills, x)} trunk="#5a4030" leaves={['#5e7a2c', '#6e8a34']} />
        ))}
        <Particles ctx={ctx} n={18} colors={['#ffd27a']} kind="rise" size={4} area={[0, 500, W, 860]} />
      </>
    );
  },
};

const fireflyMeadow: SceneDef = {
  sky: ['#04060e', '#16243e'],
  draw: (ctx) => {
    const hills = ridge(ctx.rand, 700, 24);
    return (
      <>
        <Stars rand={ctx.rand} n={60} />
        <rect x={960} y={150} width={112} height={112} fill="#e8ecf4" />
        <rect x={984} y={182} width={24} height={24} fill="#c8ccd8" />
        <rect x={1032} y={222} width={16} height={16} fill="#c8ccd8" />
        <Land h={ridge(ctx.rand, 600, 36, 48)} step={48} fill="#0e1c22" />
        <Ground h={hills} top="#16301e" under="#0c1a12" />
        {range(14).map((i) => {
          const x = snap(80 + ctx.rand() * 1240);
          return <rect key={i} x={x} y={at(hills, x) - 32} width={48} height={32} fill="#1c3a24" />;
        })}
        {range(40).map((i) => {
          const x = snap(ctx.rand() * W);
          return <rect key={i} x={x} y={at(hills, x) - 8} width={8} height={8} fill={pick(ctx.rand, ['#e6d04a', '#d06aa0', '#f0f0f0', '#7aa0e0'])} />;
        })}
        <Particles ctx={ctx} n={46} colors={['#d8f070', '#f0f890']} kind="blink" size={6} area={[0, 380, W, 760]} />
      </>
    );
  },
};

const paleGarden: SceneDef = {
  sky: ['#1a1d1d', '#6a706c'],
  draw: (ctx) => {
    const hills = ridge(ctx.rand, 730, 12);
    const trees = [120, 420, 760, 1080, 1320];
    return (
      <>
        <rect x={0} y={420} width={W} height={60} fill="#ffffff" opacity={0.05} />
        <rect x={0} y={540} width={W} height={80} fill="#ffffff" opacity={0.06} />
        {trees.map((x, i) => {
          const y = at(hills, x);
          const top = 260 + (i % 2) * 70;
          return (
            <g key={x}>
              <rect x={x - 16} y={top} width={32} height={y - top} fill="#3e3a36" />
              <rect x={x - 112} y={top - 48} width={224} height={64} fill="#c9cec4" />
              <rect x={x - 80} y={top - 80} width={160} height={32} fill="#d8dcd2" />
              {range(7).map((m) => (
                <rect key={m} x={x - 104 + m * 32} y={top + 16} width={B} height={B * (1 + Math.floor(ctx.rand() * 5))} fill="#8f9988" />
              ))}
            </g>
          );
        })}
        {/* Something is watching. */}
        <g className={ctx.animated ? 'jn-blink-slow' : undefined}>
          <rect x={746} y={480} width={8} height={8} fill="#ff8a20" />
          <rect x={766} y={480} width={8} height={8} fill="#ff8a20" />
        </g>
        <Ground h={hills} top="#7d8676" under="#3a3632" />
        {range(18).map((i) => {
          const x = snap(ctx.rand() * W);
          return <rect key={i} x={x} y={at(hills, x) - 8} width={8} height={8} fill={pick(ctx.rand, ['#ff9a3a', '#e8e4dc'])} />;
        })}
        <Particles ctx={ctx} n={20} colors={['#c9cec4']} kind="fall" size={4} />
      </>
    );
  },
};

const trialChambers: SceneDef = {
  sky: ['#26282a', '#3a3e3c'],
  draw: (ctx) => (
    <>
      <defs>
        <pattern id="jn-tuff" width={64} height={32} patternUnits="userSpaceOnUse">
          <rect width={64} height={32} fill="#4a4f4a" />
          <rect width={64} height={2} fill="#3a3e3a" />
          <rect y={16} width={64} height={2} fill="#3a3e3a" />
          <rect x={30} width={2} height={16} fill="#3a3e3a" />
          <rect x={14} y={16} width={2} height={16} fill="#3a3e3a" />
        </pattern>
        <pattern id="jn-floor" width={64} height={64} patternUnits="userSpaceOnUse">
          <rect width={64} height={64} fill="#5a5f58" />
          <rect width={32} height={32} fill="#4e534c" />
          <rect x={32} y={32} width={32} height={32} fill="#4e534c" />
        </pattern>
      </defs>
      <rect width={W} height={H} fill="url(#jn-tuff)" />
      {[-80, 520, 1120].map((x) => (
        <g key={x}>
          <rect x={x + 40} y={260} width={280} height={420} fill="#2a2d2b" />
          <rect x={x + 24} y={240} width={312} height={24} fill="#b8643a" />
          <rect x={x + 24} y={240} width={312} height={8} fill="#4f9e8a" />
          {range(5).map((i) => (
            <rect key={i} x={x + 72 + i * 48} y={300} width={24} height={360} fill="#3a3e3c" opacity={0.6} />
          ))}
        </g>
      ))}
      <rect y={680} width={W} height={H - 680} fill="url(#jn-floor)" />
      <rect y={672} width={W} height={8} fill="#b8643a" />
      {/* Trial spawner. */}
      <rect x={652} y={584} width={96} height={96} fill="#1e2022" />
      <rect className={ctx.animated ? 'jn-blink-slow' : undefined} x={676} y={608} width={48} height={48} fill="#ff9a30" />
      {range(4).map((i) => (
        <rect key={i} x={652 + i * 32} y={584} width={4} height={96} fill="#3a3e40" />
      ))}
      {[260, 1140].map((x) => (
        <rect key={x} className={ctx.animated ? 'jn-blink' : undefined} x={x} y={200} width={32} height={32} fill="#ffd27a" />
      ))}
      <Particles ctx={ctx} n={16} colors={['#ffb040', '#ff7a20']} kind="rise" size={6} area={[660, 560, 740, 640]} />
      <Particles ctx={ctx} n={10} colors={['#bfe6ff']} kind="drift" size={4} area={[0, 300, W, 640]} />
    </>
  ),
};

const cherryGrove: SceneDef = {
  sky: ['#3a2840', '#f2a6a0'],
  draw: (ctx) => {
    const hills = ridge(ctx.rand, 710, 28);
    const pinks = ['#f6bcd4', '#e894bc', '#fad0e2'];
    return (
      <>
        <rect x={1000} y={330} width={96} height={96} fill="#ffe0c0" opacity={0.85} />
        <Land h={ridge(ctx.rand, 560, 48, 64)} step={64} fill="#8a6688" />
        <Land h={ridge(ctx.rand, 640, 32, 48)} step={48} fill="#6a5a6a" />
        <Ground h={hills} top="#6a9a3a" under="#4a2e2a" />
        {[200, 610, 1040].map((x, i) => {
          const y = at(hills, x);
          const s = 1 + (i === 1 ? 0.4 : 0);
          return (
            <g key={x}>
              <rect x={x - 12} y={y - 120 * s} width={24} height={120 * s} fill="#4a2e38" />
              <rect x={x + 12} y={y - 100 * s} width={48} height={16} fill="#4a2e38" />
              <rect x={x - 150 * s} y={y - 190 * s} width={300 * s} height={80 * s} fill={pinks[1]} />
              <rect x={x - 110 * s} y={y - 230 * s} width={220 * s} height={48 * s} fill={pinks[0]} />
              <rect x={x - 60 * s} y={y - 254 * s} width={120 * s} height={32 * s} fill={pinks[2]} />
              {range(6).map((p) => (
                <rect key={p} x={snap(x - 140 * s + ctx.rand() * 280 * s)} y={y - 120 * s} width={B} height={B} fill={pinks[1]} />
              ))}
            </g>
          );
        })}
        {range(40).map((i) => {
          const x = snap(ctx.rand() * W);
          return <rect key={i} x={x} y={at(hills, x)} width={B} height={4} fill={pick(ctx.rand, pinks)} />;
        })}
        <Particles ctx={ctx} n={40} colors={pinks} kind="fall" size={8} />
      </>
    );
  },
};

const deepDark: SceneDef = {
  sky: ['#020305', '#08141a'],
  draw: (ctx) => {
    const floor = ridge(ctx.rand, 740, 12);
    return (
      <>
        <Land h={ridge(ctx.rand, 140, 40, 48)} step={48} fill="#05080a" top />
        {range(14).map((i) => (
          <rect key={i} x={snap(ctx.rand() * W)} y={100} width={B} height={60 + ctx.rand() * 120} fill="#06090c" />
        ))}
        {/* Ancient city. */}
        <rect x={420} y={300} width={560} height={460} fill="#1a1e24" />
        <rect x={520} y={380} width={360} height={380} fill="#0a0d10" />
        <rect x={400} y={280} width={600} height={32} fill="#262b33" />
        {[440, 600, 760, 920].map((x) => (
          <rect key={x} x={x} y={312} width={40} height={448} fill="#232830" />
        ))}
        <rect x={560} y={420} width={280} height={24} fill="#123c44" />
        <rect x={560} y={420} width={24} height={340} fill="#123c44" />
        <rect x={816} y={420} width={24} height={340} fill="#123c44" />
        {[200, 470, 930, 1200].map((x, i) => (
          <g key={x}>
            <rect x={x + 6} y={200 + (i % 2) * 60} width={4} height={80} fill="#2a2f36" />
            <rect className={ctx.animated ? 'jn-blink-slow' : undefined} x={x - 8} y={280 + (i % 2) * 60} width={32} height={32} fill="#5fe0e8" />
          </g>
        ))}
        <Ground h={floor} top="#0d2c32" under="#071418" />
        {range(30).map((i) => {
          const x = snap(ctx.rand() * W);
          return (
            <rect
              key={i}
              className={ctx.animated && i % 3 === 0 ? 'jn-blink-slow' : undefined}
              x={x}
              y={at(floor, x) - (i % 4 === 0 ? 8 : 0)}
              width={i % 4 === 0 ? 16 : 32}
              height={i % 4 === 0 ? 8 : 4}
              fill={i % 4 === 0 ? '#2ad6d0' : '#1e8a8a'}
            />
          );
        })}
        <Particles ctx={ctx} n={24} colors={['#5fe0e8', '#2ad6d0']} kind="rise" size={4} area={[0, 500, W, 820]} />
      </>
    );
  },
};

const frozenPeaks: SceneDef = {
  sky: ['#0c1426', '#7a96bc'],
  draw: (ctx) => {
    const far = ridge(ctx.rand, 420, 150, 32);
    const mid = ridge(ctx.rand, 560, 90, 32);
    return (
      <>
        <rect x={1100} y={200} width={64} height={64} fill="#f4f6fa" />
        <Land h={far} fill="#5a6e92" />
        {far.map((y, i) => (y < 400 ? <rect key={i} x={i * 32} y={y} width={32} height={B * (2 + (y < 330 ? 2 : 0))} fill="#e6eef8" /> : null))}
        <Land h={mid} fill="#34465f" />
        {mid.map((y, i) => (y < 540 ? <rect key={i} x={i * 32} y={y} width={32} height={B * 2} fill="#cbd8ea" /> : null))}
        <rect y={700} width={W} height={40} fill="#9ab8d4" />
        <rect y={700} width={W} height={6} fill="#cfe0f0" />
        {range(22).map((i) => {
          const x = snap(ctx.rand() * W);
          const h = 80 + snap(ctx.rand() * 80);
          return (
            <g key={i} fill="#12241a">
              <rect x={x + 12} y={720 - h} width={8} height={h} />
              {range(Math.floor(h / 24)).map((r) => (
                <rect key={r} x={x + r * 4 - 8} y={720 - h + 16 + r * 24} width={48 - r * 8 + Math.floor(h / 24) * 8 - 16} height={16} />
              ))}
            </g>
          );
        })}
        <rect y={736} width={W} height={H - 736} fill="#e6eef8" />
        <rect y={760} width={W} height={H - 760} fill="#a8b4c4" />
        <Particles ctx={ctx} n={60} colors={['#ffffff']} kind="fall" size={4} />
      </>
    );
  },
};

const lushCaves: SceneDef = {
  sky: ['#0a120c', '#182418'],
  draw: (ctx) => {
    const ceiling = ridge(ctx.rand, 180, 40, 32);
    const floor = ridge(ctx.rand, 720, 16, 32);
    return (
      <>
        <polygon points="620,0 780,0 980,700 460,700" fill="#d8f0a0" opacity={0.06} />
        <Land h={ceiling} fill="#1c2a1c" top />
        <Land h={ceiling.map((v) => v - B)} fill="#4a7a2a" top />
        <Land h={ceiling.map((v) => v - 2 * B)} fill="#121c12" top />
        {range(22).map((i) => {
          const x = snap(ctx.rand() * W);
          const len = 80 + ctx.rand() * 240;
          const top = at(ceiling, x);
          return (
            <g key={i} className={ctx.animated ? 'jn-sway' : undefined}>
              <rect x={x} y={top} width={6} height={len} fill="#3a6a24" />
              {range(Math.floor(len / 48)).map((b) => (
                <rect key={b} x={x - 4} y={top + 30 + b * 48} width={14} height={14} fill="#f2a030" />
              ))}
            </g>
          );
        })}
        <rect x={980} y={672} width={300} height={64} fill="#2a5a8a" />
        <rect x={980} y={672} width={300} height={6} fill="#5a8ac0" />
        <g className={ctx.animated ? 'jn-swim' : undefined}>
          <rect x={1080} y={696} width={40} height={16} fill="#f0a0c0" />
          <rect x={1072} y={690} width={8} height={8} fill="#e06a9a" />
        </g>
        <Ground h={floor} top="#5a8a30" under="#2e3a24" />
        {[260, 560, 820].map((x, i) => {
          const y = at(floor, x);
          return (
            <g key={x}>
              <rect x={x} y={y - 96 - i * 24} width={8} height={96 + i * 24} fill="#5aa040" />
              <rect x={x - 40} y={y - 112 - i * 24} width={88} height={16} fill="#6ab84a" />
            </g>
          );
        })}
        {[120, 420, 700, 1340].map((x) => (
          <g key={x}>
            <rect x={x - 48} y={at(floor, x) - 48} width={96} height={48} fill="#4a7a2a" />
            <rect x={x - 24} y={at(floor, x) - 48} width={8} height={8} fill="#e07ad0" />
            <rect x={x + 16} y={at(floor, x) - 32} width={8} height={8} fill="#e07ad0" />
          </g>
        ))}
        <Particles ctx={ctx} n={30} colors={['#9ad86a', '#c8f08a']} kind="drift" size={4} area={[0, 200, W, 700]} />
      </>
    );
  },
};

const nether: SceneDef = {
  sky: ['#1a0404', '#5a1410'],
  draw: (ctx) => {
    const ceiling = ridge(ctx.rand, 120, 40, 48);
    const shore = ridge(ctx.rand, 690, 20, 32);
    return (
      <>
        <Land h={ceiling} step={48} fill="#3a0c0c" top />
        {[160, 380, 1020, 1260].map((x, i) => (
          <rect key={x} x={x} y={200 + i * 40} width={48 + (i % 2) * 16} height={600} fill="#2e2c34" />
        ))}
        <g className={ctx.animated ? 'jn-float' : undefined}>
          <rect x={560} y={240} width={96} height={96} fill="#f2f0ee" />
          <rect x={580} y={272} width={16} height={8} fill="#5a5a5a" />
          <rect x={620} y={272} width={16} height={8} fill="#5a5a5a" />
          <rect x={596} y={300} width={24} height={16} fill="#5a5a5a" />
          {range(5).map((i) => (
            <rect key={i} x={568 + i * 18} y={336} width={8} height={40 + (i % 2) * 24} fill="#dcdad6" />
          ))}
        </g>
        <rect y={740} width={W} height={H - 740} fill="#e8601c" />
        <rect className={ctx.animated ? 'jn-blink-slow' : undefined} y={740} width={W} height={12} fill="#ffb040" />
        <Land h={shore.map((v, i) => (i > 8 && i < 30 ? 900 : v))} fill="#6a1e1e" />
        {[90, 260, 1150, 1320].map((x, i) => {
          const y = at(shore, x);
          const warped = i % 2 === 1;
          return (
            <g key={x}>
              <rect x={x - 8} y={y - 120} width={16} height={120} fill={warped ? '#2a6a6a' : '#7a2030'} />
              <rect x={x - 56} y={y - 168} width={112} height={56} fill={warped ? '#1fa898' : '#b8202e'} />
              <rect x={x - 32} y={y - 192} width={64} height={24} fill={warped ? '#1fa898' : '#b8202e'} />
            </g>
          );
        })}
        <Particles ctx={ctx} n={40} colors={['#ffb040', '#ff7020', '#ffd080']} kind="rise" size={5} area={[0, 500, W, 860]} />
      </>
    );
  },
};

const savannaVillage: SceneDef = {
  sky: ['#2a1a2a', '#f2a464'],
  draw: (ctx) => {
    const hills = ridge(ctx.rand, 720, 10);
    const house = (x: number, w: number, h: number) => {
      const y = at(hills, x);
      return (
        <g key={x}>
          <rect x={x} y={y - h} width={w} height={h} fill="#c8a072" />
          <rect x={x} y={y - h} width={8} height={h} fill="#7a5a3a" />
          <rect x={x + w - 8} y={y - h} width={8} height={h} fill="#7a5a3a" />
          {range(Math.ceil(w / 2 / B) + 1).map((i) => (
            <rect key={i} x={x - B + i * B} y={y - h - (i + 1) * B} width={w + 2 * B - i * 2 * B} height={B} fill="#8a4a2a" />
          ))}
          <rect x={x + w / 2 - 12} y={y - 40} width={24} height={40} fill="#4a3020" />
          <rect className={ctx.animated ? 'jn-blink-slow' : undefined} x={x + 16} y={y - h + 24} width={16} height={16} fill="#ffd27a" />
        </g>
      );
    };
    return (
      <>
        <rect x={560} y={400} width={128} height={128} fill="#ffd890" opacity={0.85} />
        <Land h={ridge(ctx.rand, 620, 20, 64)} step={64} fill="#8a5232" />
        {/* Pillager outpost on the horizon. */}
        <rect x={1180} y={460} width={64} height={180} fill="#3a2826" />
        <rect x={1164} y={444} width={96} height={24} fill="#3a2826" />
        <rect x={1236} y={420} width={24} height={40} fill="#e8e0d0" />
        <Ground h={hills} top="#a0a042" under="#7a5232" />
        {house(260, 128, 96)}
        {house(460, 96, 72)}
        {house(820, 144, 112)}
        {[120, 680, 1060].map((x) => {
          const y = at(hills, x);
          return (
            <g key={x} fill="#6a5a4a">
              <rect x={x} y={y - 64} width={16} height={64} />
              <rect x={x + 16} y={y - 96} width={16} height={40} />
              <rect x={x - 64} y={y - 128} width={192} height={32} fill="#5a7a2a" />
            </g>
          );
        })}
        <Particles ctx={ctx} n={12} colors={['#f0c040']} kind="drift" size={6} area={[0, 500, W, 720]} />
      </>
    );
  },
};

const ocean: SceneDef = {
  sky: ['#1a6a9a', '#04121e'],
  draw: (ctx) => {
    const floor = ridge(ctx.rand, 740, 20);
    const coral = ['#e05a7a', '#f0c040', '#4aa0e0', '#a05ad0', '#e07a3a'];
    return (
      <>
        <rect width={W} height={40} fill="#6ab8e0" opacity={0.4} />
        {[200, 560, 900, 1200].map((x) => (
          <polygon key={x} points={`${x},0 ${x + 80},0 ${x + 260},760 ${x + 120},760`} fill="#bfe8ff" opacity={0.05} />
        ))}
        {/* Shipwreck. */}
        <g transform="rotate(-8 1100 640)">
          <rect x={960} y={600} width={320} height={80} fill="#3a2a1e" />
          <rect x={1000} y={560} width={200} height={40} fill="#4a3624" />
          <rect x={1080} y={360} width={12} height={200} fill="#3a2a1e" />
        </g>
        <Ground h={floor} top="#c2b280" under="#8a7a58" />
        {range(16).map((i) => {
          const x = snap(ctx.rand() * 900);
          const y = at(floor, x);
          const c = pick(ctx.rand, coral);
          return (
            <g key={i} fill={c}>
              <rect x={x} y={y - 32} width={B} height={32} />
              <rect x={x - B} y={y - 48} width={B} height={24} />
              <rect x={x + B} y={y - 56} width={B} height={32} />
            </g>
          );
        })}
        {range(14).map((i) => {
          const x = snap(ctx.rand() * W);
          const len = 160 + ctx.rand() * 280;
          return (
            <g key={i} className={ctx.animated ? 'jn-sway' : undefined}>
              {range(Math.floor(len / B)).map((s) => (
                <rect key={s} x={x + (s % 2) * 4} y={at(floor, x) - (s + 1) * B} width={12} height={B} fill={s % 3 ? '#2e7a3a' : '#3a8a44'} />
              ))}
            </g>
          );
        })}
        {range(8).map((i) => (
          <rect
            key={i}
            className={ctx.animated ? 'jn-swim' : undefined}
            x={snap(ctx.rand() * W)}
            y={300 + ctx.rand() * 300}
            width={24}
            height={12}
            fill={pick(ctx.rand, ['#f08a30', '#f0e060', '#8ad0f0'])}
            style={{ animationDelay: `${-ctx.rand() * 10}s` }}
          />
        ))}
        <Particles ctx={ctx} n={30} colors={['#cfefff']} kind="rise" size={6} area={[0, 400, W, 860]} />
      </>
    );
  },
};

const theEnd: SceneDef = {
  sky: ['#05030a', '#1c1030'],
  draw: (ctx) => {
    const island = range(Math.ceil(W / 32) + 1).map((i) => {
      const d = Math.abs(i * 32 - 600) / 600;
      return d > 1 ? 1000 : snap(660 + d * d * 120);
    });
    return (
      <>
        <Stars rand={ctx.rand} n={90} color="#e8d8ff" maxY={600} />
        {/* Ender dragon. */}
        <g fill="#0a0810" className={ctx.animated ? 'jn-float' : undefined}>
          <rect x={300} y={200} width={160} height={24} />
          <rect x={460} y={192} width={48} height={32} />
          <rect x={340} y={150} width={24} height={50} />
          <rect x={300} y={130} width={64} height={24} />
          <rect x={380} y={224} width={24} height={50} />
          <rect x={380} y={268} width={80} height={20} />
          <rect x={220} y={208} width={80} height={12} />
          <rect x={496} y={200} width={8} height={8} fill="#c050f0" />
        </g>
        <g>
          <rect x={1060} y={260} width={96} height={360} fill="#a676a6" />
          {range(8).map((i) => (
            <rect key={i} x={1060} y={276 + i * 44} width={96} height={8} fill="#8a5a8a" />
          ))}
          <rect x={1040} y={240} width={136} height={24} fill="#8a5a8a" />
          <rect x={1084} y={300} width={48} height={64} fill="#2a1a3a" />
          <Island x={960} y={620} w={304} grass="#dcdaa2" dirt="#c8c690" rock="#b4b27e" />
        </g>
        <Land h={island} fill="#dcdaa2" />
        <Land h={island.map((v) => v + B)} fill="#bcba86" />
        {[260, 420, 620, 800].map((x, i) => {
          const top = 300 + ((i * 97) % 200);
          return (
            <g key={x}>
              <rect x={x} y={top} width={48} height={at(island, x) - top} fill="#16101e" />
              <rect className={ctx.animated ? 'jn-blink-slow' : undefined} x={x + 8} y={top - 40} width={32} height={32} fill="#f080f0" />
            </g>
          );
        })}
        {[120, 900].map((x) => (
          <g key={x} fill="#6a4a7a">
            <rect x={x} y={at(island, x) - 120} width={B} height={120} />
            <rect x={x - 32} y={at(island, x) - 80} width={80} height={B} />
            <rect x={x - 8} y={at(island, x) - 136} width={32} height={B} fill="#d0b0e0" />
          </g>
        ))}
        <Particles ctx={ctx} n={30} colors={['#c050f0', '#e090ff']} kind="rise" size={4} area={[0, 300, W, 860]} />
      </>
    );
  },
};

const classicOverworld: SceneDef = {
  sky: ['#4a7ad0', '#a8c8f0'],
  draw: (ctx) => {
    const hills = ridge(ctx.rand, 690, 40);
    return (
      <>
        <rect x={1080} y={200} width={80} height={80} fill="#fff8c0" />
        <g className={ctx.animated ? 'jn-clouds' : undefined}>
          {[0, 460, 900, 1340].map((x, i) => (
            <rect key={x} x={x} y={220 + (i % 2) * 70} width={240} height={32} fill="#ffffff" opacity={0.85} />
          ))}
        </g>
        <Land h={ridge(ctx.rand, 560, 60, 64)} step={64} fill="#5a8ab0" />
        {/* Waterfall off a cliff. */}
        <rect x={60} y={420} width={200} height={400} fill="#8a8a8a" />
        <rect x={60} y={420} width={200} height={B} fill="#5aaa3a" />
        <rect className={ctx.animated ? 'jn-blink-slow' : undefined} x={250} y={436} width={24} height={300} fill="#3a6ae0" />
        <Ground h={hills} top="#5aaa3a" under="#7a5432" />
        {[420, 760, 1000, 1260].map((x) => (
          <Tree key={x} x={x} y={at(hills, x)} trunk="#6a4a2a" leaves={['#3a8a2a', '#48a034']} h={56 + (x % 3) * 8} />
        ))}
        {[560, 880].map((x) => (
          <g key={x}>
            <rect x={x} y={at(hills, x) - 32} width={48} height={24} fill="#f0f0f0" />
            <rect x={x + 40} y={at(hills, x) - 40} width={16} height={16} fill="#c8c8c8" />
            <rect x={x + 4} y={at(hills, x) - 8} width={6} height={8} fill="#d8d8d8" />
            <rect x={x + 36} y={at(hills, x) - 8} width={6} height={8} fill="#d8d8d8" />
          </g>
        ))}
        {range(30).map((i) => {
          const x = snap(ctx.rand() * W);
          return <rect key={i} x={x} y={at(hills, x) - 8} width={8} height={8} fill={pick(ctx.rand, ['#e83a3a', '#f0d030'])} />;
        })}
      </>
    );
  },
};

/** The world for a Minecraft version. */
export const sceneFor = (version: string): SceneDef => {
  const [, minorText, patchText] = /^1\.(\d+)(?:\.(\d+))?/.exec(version) ?? [];
  const minor = Number(minorText);
  const patch = Number(patchText ?? 0);
  if (!minor) return skyIslands; // 26.x, snapshots and anything newer
  if (minor >= 21) {
    if (patch >= 9) return copperAge;
    if (patch >= 6) return skyIslands;
    if (patch === 5) return fireflyMeadow;
    if (patch === 4) return paleGarden;
    return trialChambers;
  }
  if (minor === 20) return cherryGrove;
  if (minor === 19) return deepDark;
  if (minor === 18) return frozenPeaks;
  if (minor === 17) return lushCaves;
  if (minor === 16) return nether;
  if (minor >= 14) return savannaVillage;
  if (minor === 13) return ocean;
  if (minor >= 9) return theEnd;
  return classicOverworld;
};

/** Keyframes for the animated bits; motion stops for reduced-motion users. */
export const SCENE_CSS = `
.jn-fall,.jn-rise,.jn-drift,.jn-blink,.jn-blink-slow,.jn-float,.jn-sway,.jn-swim,.jn-clouds{animation-iteration-count:infinite;animation-timing-function:linear;transform-box:fill-box}
.jn-fall{animation-name:jn-fall;animation-duration:12s}
.jn-rise{animation-name:jn-rise;animation-duration:10s}
.jn-drift{animation-name:jn-drift;animation-duration:14s;animation-timing-function:ease-in-out;animation-direction:alternate}
.jn-blink{animation-name:jn-blink;animation-duration:3s;animation-timing-function:ease-in-out}
.jn-blink-slow{animation-name:jn-blink;animation-duration:6s;animation-timing-function:ease-in-out}
.jn-float{animation-name:jn-float;animation-duration:8s;animation-timing-function:ease-in-out;animation-direction:alternate}
.jn-sway{animation-name:jn-sway;animation-duration:6s;animation-timing-function:ease-in-out;animation-direction:alternate;transform-origin:top}
.jn-swim{animation-name:jn-swim;animation-duration:18s;animation-timing-function:ease-in-out;animation-direction:alternate}
.jn-clouds{animation-name:jn-clouds;animation-duration:120s;animation-direction:alternate}
@keyframes jn-fall{from{transform:translate(0,-200px)}to{transform:translate(-160px,900px)}}
@keyframes jn-rise{from{transform:translate(0,0);opacity:0}15%{opacity:1}to{transform:translate(20px,-420px);opacity:0}}
@keyframes jn-drift{from{transform:translate(-30px,10px)}to{transform:translate(40px,-30px)}}
@keyframes jn-blink{0%,100%{opacity:.25}50%{opacity:1}}
@keyframes jn-float{from{transform:translateY(-12px)}to{transform:translateY(12px)}}
@keyframes jn-sway{from{transform:skewX(-3deg)}to{transform:skewX(3deg)}}
@keyframes jn-swim{from{transform:translateX(-120px)}to{transform:translateX(120px)}}
@keyframes jn-clouds{from{transform:translateX(-80px)}to{transform:translateX(80px)}}
@media (prefers-reduced-motion: reduce){[class^="jn-"]{animation:none!important}}
`;
