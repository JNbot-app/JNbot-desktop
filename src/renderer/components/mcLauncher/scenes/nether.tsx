import { B, H, W, Ground, Land, Particles, at, range, ridge, snap, type SceneDef } from './kit';

/* The Nether: no sky, no weather, just ash, embers and lava. */

export const nether: SceneDef = {
  id: 'nether',
  name: 'Nether wastes',
  realm: 'nether',
  sky: ['#1a0404', '#5a1410'],
  draw: (ctx) => {
    const ceiling = ridge(ctx.rand, 120, 40, 48);
    const shore = ridge(ctx.rand, 690, 20, 32).map((v, i) => (i > 8 && i < 30 ? 900 : v));
    ctx.walk(shore);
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
        <Land h={shore} fill="#6a1e1e" />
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

export const soulSandValley: SceneDef = {
  id: 'soul-sand-valley',
  name: 'Soul sand valley',
  realm: 'nether',
  sky: ['#0a1416', '#24383a'],
  draw: (ctx) => {
    const floor = ctx.walk(ridge(ctx.rand, 720, 20));
    return (
      <>
        <Land h={ridge(ctx.rand, 110, 40, 48)} step={48} fill="#1a1612" top />
        <Land h={ridge(ctx.rand, 600, 40, 64)} step={64} fill="#2e2620" />
        {/* A fossil ribcage half buried in the sand. */}
        {(() => {
          const g = at(floor, 440);
          return (
            <g fill="#e8e0cc">
              <rect x={320} y={g - 136} width={256} height={12} />
              <rect x={576} y={g - 152} width={48} height={36} />
              <rect x={588} y={g - 140} width={10} height={10} fill="#3a2c22" />
              {range(7).map((i) => {
                const h = 48 + Math.round(Math.sin((Math.PI * (i + 1)) / 8) * 64);
                return (
                  <g key={i}>
                    <rect x={336 + i * 34} y={g - 124} width={10} height={h} />
                    <rect x={336 + i * 34} y={g - 124 + h - 10} width={22} height={10} />
                  </g>
                );
              })}
            </g>
          );
        })()}
        <Ground h={floor} top="#5a4434" under="#3a2c22" />
        {range(8).map((i) => {
          const x = snap(140 + ctx.rand() * 1120);
          const y = at(floor, x);
          return (
            <g key={i}>
              <rect x={x} y={y - 32} width={8} height={32} fill="#5a5a6a" />
              <rect className={ctx.animated ? 'jn-blink-slow' : undefined} x={x - 4} y={y - 48} width={16} height={16} fill="#5ad8e8" style={{ animationDelay: `${-i * 0.7}s` }} />
            </g>
          );
        })}
        {/* A nether fortress bridge far away. */}
        <g fill="#24161a" opacity={0.85}>
          <rect x={860} y={420} width={540} height={20} />
          {range(17).map((i) => (
            <rect key={i} x={868 + i * 32} y={404} width={6} height={16} />
          ))}
          <rect x={860} y={404} width={540} height={4} />
          {[900, 1100, 1300].map((x) => (
            <rect key={x} x={x} y={440} width={40} height={280} />
          ))}
        </g>
        <Particles ctx={ctx} n={36} colors={['#7ae8f0', '#b8f4f8']} kind="rise" size={4} area={[0, 480, W, 860]} />
      </>
    );
  },
};

export const basaltDeltas: SceneDef = {
  id: 'basalt-deltas',
  name: 'Basalt deltas',
  realm: 'nether',
  sky: ['#2a2428', '#5a4a4c'],
  draw: (ctx) => {
    const floor = ctx.walk(ridge(ctx.rand, 730, 24));
    return (
      <>
        <Land h={ridge(ctx.rand, 140, 50, 48)} step={48} fill="#1a1618" top />
        {range(16).map((i) => {
          const x = snap(ctx.rand() * W);
          const h = 120 + snap(ctx.rand() * 300);
          return (
            <g key={i}>
              <rect x={x} y={760 - h} width={48} height={h} fill={i % 2 ? '#3a383e' : '#46444a'} />
              <rect x={x} y={760 - h} width={48} height={B / 2} fill="#5a585e" />
            </g>
          );
        })}
        {range(6).map((i) => {
          const x = snap(100 + ctx.rand() * 1200);
          return <rect key={i} x={x} y={at(floor, x) + 4} width={64} height={12} fill="#f07a20" />;
        })}
        <Ground h={floor} top="#4a484e" under="#2a282c" />
        {/* A magma cube bouncing. */}
        <g className={ctx.animated ? 'jn-float' : undefined}>
          <rect x={980} y={at(floor, 1000) - 56} width={40} height={40} fill="#5a1e10" />
          <rect x={980} y={at(floor, 1000) - 44} width={40} height={6} fill="#ff8a20" />
          <rect x={988} y={at(floor, 1000) - 52} width={8} height={6} fill="#ffd040" />
          <rect x={1004} y={at(floor, 1000) - 52} width={8} height={6} fill="#ffd040" />
        </g>
        <Particles ctx={ctx} n={60} colors={['#c8c0c4', '#8a8288']} kind="fall" size={4} />
      </>
    );
  },
};
