import { B, H, W, Ground, Island, Land, Particles, Stars, Tree, at, pick, platforms, range, ridge, snap, type SceneDef } from './kit';

/* Open-sky worlds: these follow the clock, the weather and (where seasonal) the seasons. */

export const skyIslands: SceneDef = {
  id: 'sky-islands',
  name: 'Sky islands',
  realm: 'overworld',
  sky: ['#2f6aa8', '#a6d0ec'],
  sun: { x: 1060, y: 180, size: 80, color: '#fff4c4' },
  seasonal: true,
  draw: (ctx) => {
    ctx.walk(platforms([[180, 352, 430], [880, 208, 350]]));
    return (
      <>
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
    );
  },
};

export const copperAge: SceneDef = {
  id: 'copper-age',
  name: 'Copper age',
  realm: 'overworld',
  sky: ['#2c1a1a', '#e48a4c'],
  sun: { x: 300, y: 380, size: 112, color: '#ffcf80' },
  seasonal: true,
  draw: (ctx) => {
    const hills = ctx.walk(ridge(ctx.rand, 720, 24));
    const ground = at(hills, 900);
    const copper = ['#c8703c', '#b8643a', '#a86a4a', '#6aa088', '#4f9e8a'];
    return (
      <>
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

export const fireflyMeadow: SceneDef = {
  id: 'firefly-meadow',
  name: 'Firefly meadow',
  realm: 'overworld',
  sky: ['#04060e', '#16243e'],
  draw: (ctx) => {
    const hills = ctx.walk(ridge(ctx.rand, 700, 24));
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

export const paleGarden: SceneDef = {
  id: 'pale-garden',
  name: 'Pale garden',
  realm: 'overworld',
  sky: ['#1a1d1d', '#6a706c'],
  draw: (ctx) => {
    const hills = ctx.walk(ridge(ctx.rand, 730, 12));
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

export const cherryGrove: SceneDef = {
  id: 'cherry-grove',
  name: 'Cherry grove',
  realm: 'overworld',
  sky: ['#3a2840', '#f2a6a0'],
  sun: { x: 1000, y: 330, size: 96, color: '#ffe0c0' },
  draw: (ctx) => {
    const hills = ctx.walk(ridge(ctx.rand, 710, 28));
    const pinks = ['#f6bcd4', '#e894bc', '#fad0e2'];
    return (
      <>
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

export const frozenPeaks: SceneDef = {
  id: 'frozen-peaks',
  name: 'Frozen peaks',
  realm: 'overworld',
  sky: ['#0c1426', '#7a96bc'],
  sun: { x: 1100, y: 200, size: 64, color: '#f4f6fa' },
  climate: 'cold',
  draw: (ctx) => {
    const far = ridge(ctx.rand, 420, 150, 32);
    const mid = ridge(ctx.rand, 560, 90, 32);
    ctx.walk(range(far.length).map(() => 736));
    return (
      <>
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

export const savannaVillage: SceneDef = {
  id: 'savanna-village',
  name: 'Savanna village',
  realm: 'overworld',
  sky: ['#2a1a2a', '#f2a464'],
  sun: { x: 560, y: 400, size: 128, color: '#ffd890' },
  seasonal: true,
  climate: 'dry',
  draw: (ctx) => {
    const hills = ctx.walk(ridge(ctx.rand, 720, 10));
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

export const classicOverworld: SceneDef = {
  id: 'classic',
  name: 'Plains',
  realm: 'overworld',
  sky: ['#4a7ad0', '#a8c8f0'],
  sun: { x: 1080, y: 200, size: 80, color: '#fff8c0' },
  seasonal: true,
  draw: (ctx) => {
    const hills = ctx.walk(ridge(ctx.rand, 690, 40));
    return (
      <>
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

const Cactus = ({ x, y, h, arms }: { x: number; y: number; h: number; arms: number }) => (
  <g fill="#4a8a2a">
    <rect x={x} y={y - h} width={B} height={h} />
    <rect x={x + 4} y={y - h} width={4} height={h} fill="#3a7222" />
    {arms % 2 === 1 && <rect x={x - 12} y={y - h + 20} width={12} height={8} />}
    {arms % 2 === 1 && <rect x={x - 12} y={y - h + 4} width={8} height={20} />}
    {arms > 1 && <rect x={x + B} y={y - h + 32} width={12} height={8} />}
    {arms > 1 && <rect x={x + B + 4} y={y - h + 16} width={8} height={20} />}
  </g>
);

export const desert: SceneDef = {
  id: 'desert',
  name: 'Desert',
  realm: 'overworld',
  sky: ['#4a8ad0', '#f0d8a8'],
  sun: { x: 1020, y: 170, size: 96, color: '#fff6d0' },
  climate: 'dry',
  draw: (ctx) => {
    const dunes = ctx.walk(ridge(ctx.rand, 720, 18));
    const base = at(dunes, 780);
    return (
      <>
        <Land h={ridge(ctx.rand, 600, 30, 64)} step={64} fill="#e4c890" />
        <Land h={ridge(ctx.rand, 660, 24, 48)} step={48} fill="#d6b478" />
        {/* Desert temple. */}
        {range(9).map((i) => (
          <rect key={i} x={640 + i * B} y={base - (i + 1) * 24} width={288 - i * 2 * B} height={24} fill={i % 3 === 1 ? '#d8803a' : i % 2 ? '#d8b878' : '#cca468'} />
        ))}
        {[620, 900].map((x) => (
          <g key={x}>
            <rect x={x} y={base - 240} width={48} height={240} fill="#d2ad70" />
            <rect x={x} y={base - 256} width={48} height={16} fill="#c09060" />
            <rect x={x + 16} y={base - 200} width={16} height={24} fill="#8a5a32" />
          </g>
        ))}
        <rect x={768} y={base - 56} width={32} height={56} fill="#6a4628" />
        <Ground h={dunes} top="#ead49a" under="#d0b47a" />
        {[140, 360, 520, 1080, 1280].map((x, i) => (
          <Cactus key={x} x={x} y={at(dunes, x)} h={48 + (i % 3) * 24} arms={i % 4} />
        ))}
        {range(10).map((i) => {
          const x = snap(ctx.rand() * W);
          return <rect key={i} x={x} y={at(dunes, x) - 12} width={12} height={12} fill="#8a6a3a" opacity={0.8} />;
        })}
        <Particles ctx={ctx} n={14} colors={['#f4e0b0']} kind="drift" size={4} area={[0, 480, W, 760]} />
      </>
    );
  },
};

export const badlands: SceneDef = {
  id: 'badlands',
  name: 'Badlands',
  realm: 'overworld',
  sky: ['#3a6aa8', '#f0c090'],
  sun: { x: 300, y: 210, size: 88, color: '#fff2c8' },
  climate: 'dry',
  draw: (ctx) => {
    const bands = ['#b0583a', '#d88a4a', '#e4c0a0', '#a24a32', '#c87a52', '#8a4a3a'];
    const mesa = ridge(ctx.rand, 470, 90, 96).map((v) => Math.round(v / 48) * 48);
    const floor = ctx.walk(ridge(ctx.rand, 730, 12));
    return (
      <>
        <Land h={ridge(ctx.rand, 560, 50, 128)} step={128} fill="#c88a6a" />
        {bands.map((c, i) => (
          <Land key={c} h={mesa} step={96} fill={c} y={i * 28} />
        ))}
        {/* Mineshaft opening in the cliff. */}
        <rect x={980} y={600} width={72} height={96} fill="#2a1a14" />
        <rect x={972} y={592} width={88} height={12} fill="#7a5a32" />
        <rect x={972} y={600} width={12} height={96} fill="#7a5a32" />
        <rect x={1048} y={600} width={12} height={96} fill="#7a5a32" />
        <rect className={ctx.animated ? 'jn-blink-slow' : undefined} x={1008} y={624} width={12} height={12} fill="#ffd27a" />
        <Ground h={floor} top="#c8683a" under="#9a4a2a" />
        {range(12).map((i) => {
          const x = snap(ctx.rand() * W);
          return (
            <g key={i} fill="#7a5a34">
              <rect x={x} y={at(floor, x) - 16} width={4} height={16} />
              <rect x={x - 8} y={at(floor, x) - 12} width={20} height={4} />
            </g>
          );
        })}
        <Particles ctx={ctx} n={10} colors={['#f0c090']} kind="drift" size={4} area={[0, 520, W, 760]} />
      </>
    );
  },
};

export const jungle: SceneDef = {
  id: 'jungle',
  name: 'Jungle',
  realm: 'overworld',
  sky: ['#3a8ab0', '#c8ecd0'],
  sun: { x: 1160, y: 160, size: 80, color: '#fffbd8' },
  seasonal: true,
  draw: (ctx) => {
    const hills = ctx.walk(ridge(ctx.rand, 720, 20));
    const greens = ['#2e7a22', '#3a9a2a', '#24661c'];
    return (
      <>
        <Land h={ridge(ctx.rand, 560, 50, 48)} step={48} fill="#3a7a4a" />
        <Land h={ridge(ctx.rand, 620, 40, 32)} fill="#2e6a32" />
        {[120, 520, 980, 1300].map((x, i) => {
          const y = at(hills, x);
          const top = 200 + (i % 2) * 80;
          return (
            <g key={x}>
              <rect x={x - 16} y={top} width={32} height={y - top} fill="#5a4224" />
              <rect x={x - 8} y={top} width={8} height={y - top} fill="#4a3620" />
              <rect x={x - 128} y={top - 32} width={256} height={64} fill={greens[0]} />
              <rect x={x - 96} y={top - 72} width={192} height={48} fill={greens[1]} />
              <rect x={x - 160} y={top + 16} width={64} height={24} fill={greens[2]} />
              <rect x={x + 16} y={top + 120} width={48} height={8} fill="#5a4224" />
              <rect x={x + 48} y={top + 96} width={80} height={32} fill={greens[0]} />
              {range(5).map((v) => (
                <rect
                  key={v}
                  className={ctx.animated ? 'jn-sway' : undefined}
                  x={x - 120 + v * 56}
                  y={top + 32}
                  width={4}
                  height={60 + ((v * 37) % 90)}
                  fill="#2a6a1a"
                />
              ))}
              <rect x={x + 16} y={top + 64} width={12} height={16} fill="#a8622a" />
            </g>
          );
        })}
        {range(9).map((i) => {
          const x = 700 + i * 20 + (i % 3) * 6;
          const h = 120 + ((i * 53) % 120);
          return (
            <g key={i}>
              <rect x={x} y={at(hills, x) - h} width={8} height={h} fill="#7ab83a" />
              {range(Math.floor(h / 32)).map((s) => (
                <rect key={s} x={x} y={at(hills, x) - h + s * 32} width={8} height={4} fill="#5a9a2a" />
              ))}
            </g>
          );
        })}
        <Ground h={hills} top="#3e9a2a" under="#6a4a2a" />
        {range(18).map((i) => {
          const x = snap(ctx.rand() * W);
          return <rect key={i} x={x - 16} y={at(hills, x) - 24} width={40} height={24} fill={pick(ctx.rand, greens)} />;
        })}
        {/* A parrot. */}
        <g className={ctx.animated ? 'jn-drift' : undefined}>
          <rect x={860} y={320} width={24} height={16} fill="#e02a2a" />
          <rect x={884} y={316} width={12} height={12} fill="#e02a2a" />
          <rect x={896} y={320} width={6} height={6} fill="#f0d030" />
          <rect x={852} y={330} width={12} height={8} fill="#2a6ae0" />
        </g>
      </>
    );
  },
};

export const mushroomFields: SceneDef = {
  id: 'mushroom-fields',
  name: 'Mushroom fields',
  realm: 'overworld',
  sky: ['#4a6ab8', '#d0c0e4'],
  sun: { x: 260, y: 190, size: 80, color: '#fff4dc' },
  draw: (ctx) => {
    const isle = ridge(ctx.rand, 710, 16).map((v, i, all) => (i < 6 || i > all.length - 7 ? H + 100 : v));
    ctx.walk(isle);
    return (
      <>
        <rect y={724} width={W} height={H - 724} fill="#3a62c8" />
        <rect y={724} width={W} height={6} fill="#6a92e8" />
        <Ground h={isle} top="#8a7a90" under="#6a5a5a" />
        {[420, 900].map((x, i) => {
          const y = at(isle, x);
          const s = i ? 0.8 : 1.1;
          return (
            <g key={x}>
              <rect x={x - 16 * s} y={y - 200 * s} width={32 * s} height={200 * s} fill="#e8dccc" />
              <rect x={x - 112 * s} y={y - 264 * s} width={224 * s} height={64 * s} fill="#c8302a" />
              <rect x={x - 80 * s} y={y - 296 * s} width={160 * s} height={32 * s} fill="#c8302a" />
              {[-80, -24, 40, 72].map((dx, d) => (
                <rect key={dx} x={x + dx * s} y={y - (d % 2 ? 288 : 248) * s} width={16 * s} height={16 * s} fill="#f4f0ea" />
              ))}
            </g>
          );
        })}
        <g>
          <rect x={1060} y={at(isle, 1060) - 120} width={24} height={120} fill="#e8dccc" />
          <rect x={980} y={at(isle, 1060) - 136} width={184} height={24} fill="#9a6a4a" />
        </g>
        {/* Mooshrooms grazing. */}
        {[620, 760].map((x) => {
          const y = at(isle, x);
          return (
            <g key={x}>
              <rect x={x} y={y - 32} width={56} height={24} fill="#b8302a" />
              <rect x={x + 8} y={y - 28} width={16} height={12} fill="#e8e0d8" />
              <rect x={x + 48} y={y - 40} width={24} height={20} fill="#b8302a" />
              <rect x={x + 4} y={y - 8} width={8} height={8} fill="#8a2a24" />
              <rect x={x + 44} y={y - 8} width={8} height={8} fill="#8a2a24" />
              <rect x={x + 20} y={y - 40} width={8} height={8} fill="#e83a3a" />
            </g>
          );
        })}
        <Particles ctx={ctx} n={22} colors={['#b8a0c8', '#d8c8e0']} kind="drift" size={4} area={[200, 400, 1200, 720]} />
      </>
    );
  },
};

export const swamp: SceneDef = {
  id: 'swamp',
  name: 'Swamp',
  realm: 'overworld',
  sky: ['#34504c', '#a0b4a4'],
  sun: { x: 980, y: 230, size: 72, color: '#eeeec8' },
  seasonal: true,
  draw: (ctx) => {
    const hills = ridge(ctx.rand, 724, 12);
    const pools = [[300, 160], [860, 220]] as const;
    const walk = hills.map((v, i) => (pools.some(([x, w]) => i * 32 + 16 > x && i * 32 + 16 < x + w) ? H + 100 : v));
    ctx.walk(walk);
    return (
      <>
        <Land h={ridge(ctx.rand, 600, 30, 48)} step={48} fill="#4a6456" />
        <Ground h={hills} top="#5a6a32" under="#4a3a2a" />
        {pools.map(([x, w]) => (
          <g key={x}>
            <rect x={x} y={at(hills, x) + 2} width={w} height={40} fill="#3a5a4a" />
            <rect x={x + 24} y={at(hills, x)} width={24} height={6} fill="#2e6a2a" />
            <rect x={x + w - 60} y={at(hills, x)} width={20} height={6} fill="#2e6a2a" />
          </g>
        ))}
        {[120, 640, 1280].map((x) => (
          <g key={x}>
            <Tree x={x} y={at(hills, x)} trunk="#4a3a24" leaves={['#4a6a2a', '#5a7a30']} h={72} w={128} />
            {[-56, -24, 40].map((dx, v) => (
              <rect key={dx} className={ctx.animated ? 'jn-sway' : undefined} x={x + dx} y={at(hills, x) - 96} width={4} height={40 + v * 16} fill="#3a5a1e" />
            ))}
          </g>
        ))}
        {/* Witch hut on stilts. */}
        {(() => {
          const y = at(hills, 1060) - 64;
          return (
            <g>
              {[1000, 1120].map((sx) => (
                <rect key={sx} x={sx} y={y} width={12} height={72} fill="#3a2a1a" />
              ))}
              <rect x={988} y={y - 80} width={152} height={80} fill="#4a3424" />
              <rect x={976} y={y - 96} width={176} height={20} fill="#2e2018" />
              <rect className={ctx.animated ? 'jn-blink-slow' : undefined} x={1012} y={y - 60} width={20} height={20} fill="#c8e070" />
              <rect x={1080} y={y - 48} width={24} height={48} fill="#2a1c12" />
            </g>
          );
        })()}
        <Particles ctx={ctx} n={18} colors={['#d8f070']} kind="blink" size={4} area={[0, 520, W, 720]} />
      </>
    );
  },
};
