import { B, H, W, Ground, Land, Particles, at, pick, range, ridge, snap, type SceneDef } from './kit';

/* Worlds under a roof or under water: no sun, no weather. */

export const trialChambers: SceneDef = {
  id: 'trial-chambers',
  name: 'Trial chambers',
  realm: 'underground',
  sky: ['#26282a', '#3a3e3c'],
  draw: (ctx) => {
    ctx.walk(range(Math.ceil(W / 32) + 1).map(() => 680));
    return (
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
    );
  },
};

export const deepDark: SceneDef = {
  id: 'deep-dark',
  name: 'Deep dark',
  realm: 'underground',
  sky: ['#020305', '#08141a'],
  draw: (ctx) => {
    const floor = ctx.walk(ridge(ctx.rand, 740, 12));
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

export const lushCaves: SceneDef = {
  id: 'lush-caves',
  name: 'Lush caves',
  realm: 'underground',
  sky: ['#0a120c', '#182418'],
  draw: (ctx) => {
    const ceiling = ridge(ctx.rand, 180, 40, 32);
    const floor = ridge(ctx.rand, 720, 16, 32);
    ctx.walk(floor.map((v, i) => (i * 32 + 16 > 980 && i * 32 + 16 < 1280 ? H + 100 : v)));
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

export const ocean: SceneDef = {
  id: 'ocean',
  name: 'Ocean',
  realm: 'underground',
  sky: ['#1a6a9a', '#04121e'],
  draw: (ctx) => {
    const floor = ctx.walk(ridge(ctx.rand, 740, 20));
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
