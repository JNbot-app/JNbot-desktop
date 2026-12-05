import { B, H, W, Island, Land, Particles, Stars, at, mix, pick, range, ridge, snap, type SceneDef } from './kit';

/* Dream worlds: made-up places with no clock, weather or seasons. */

/** A pixel disc made of `unit`-high rows; `half` keeps only the top half. */
const Disc = ({ cx, cy, r, fill, unit = 8, half = false, opacity }: { cx: number; cy: number; r: number; fill: string; unit?: number; half?: boolean; opacity?: number }) => (
  <g fill={fill} opacity={opacity}>
    {range(Math.ceil((half ? r : 2 * r) / unit)).map((i) => {
      const y = -r + i * unit + unit / 2;
      const w = Math.round((2 * Math.sqrt(Math.max(0, r * r - y * y))) / unit) * unit;
      return w > 0 ? <rect key={i} x={cx - w / 2} y={cy - r + i * unit} width={w} height={unit} /> : null;
    })}
  </g>
);

/** A pixel arc band (rainbows, rings) between radius r - thick and r, above cy. */
const Arc = ({ cx, cy, r, thick, fill, unit = 8, opacity }: { cx: number; cy: number; r: number; thick: number; fill: string; unit?: number; opacity?: number }) => (
  <g fill={fill} opacity={opacity}>
    {range(Math.floor((2 * r) / unit)).map((i) => {
      const x = -r + i * unit + unit / 2;
      const outer = Math.sqrt(Math.max(0, r * r - x * x));
      const inner = Math.sqrt(Math.max(0, (r - thick) ** 2 - x * x));
      const top = Math.round(outer / unit) * unit;
      const h = top - Math.round(inner / unit) * unit;
      return h > 0 ? <rect key={i} x={cx + x - unit / 2} y={cy - top} width={unit} height={h} /> : null;
    })}
  </g>
);

/** Layers under a surface: each [colour, depth] is drawn `depth` pixels below the top. */
const Layers = ({ h, layers }: { h: number[]; layers: [string, number][] }) => (
  <>
    {layers.map(([fill, y]) => (
      <Land key={`${fill}${y}`} h={h} fill={fill} y={y} />
    ))}
  </>
);

/** Palm fronds: sideways and upward lean of each. */
const FRONDS: [number, number][] = [[-1, 1], [-1, 0.2], [1, 1], [1, 0.2], [-0.45, 1.6], [0.45, 1.6]];

const anim = (ctx: { animated: boolean; rand: () => number }, name: string, min: number, spread: number) =>
  ctx.animated
    ? { className: name, style: { animationDuration: `${min + ctx.rand() * spread}s`, animationDelay: `${-ctx.rand() * (min + spread)}s` } }
    : {};

export const candyLand: SceneDef = {
  id: 'candy-land',
  name: 'Candy land',
  realm: 'dream',
  sky: ['#f58ab4', '#ffe4ee'],
  draw: (ctx) => {
    const hills = ctx.walk(ridge(ctx.rand, 724, 20));
    const back = ridge(ctx.rand, 560, 52, 64);
    const mid = ridge(ctx.rand, 650, 28, 48);
    const fluff = (x: number, y: number, w: number, tint: string) => (
      <g key={x} {...anim(ctx, 'jn-float', 7, 5)}>
        <rect x={x} y={y} width={w} height={32} fill={tint} />
        <rect x={x + B * 2} y={y - 24} width={w - B * 5} height={24} fill={tint} />
        <rect x={x + B} y={y + 24} width={w - 2 * B} height={8} fill={mix(tint, '#c06a9a', 0.25)} />
      </g>
    );
    const lollipop = (x: number, size: number, colors: [string, string]) => {
      const y = at(hills, x);
      const top = y - 120 * size;
      const r = 44 * size;
      return (
        <g key={x}>
          <rect x={x - 4} y={top} width={8} height={y - top} fill="#fff8f0" />
          <rect x={x} y={top} width={4} height={y - top} fill="#e8d8d0" />
          {range(4).map((i) => (
            <Disc key={i} cx={x} cy={top - r + 8} r={r - i * 11 * size} fill={colors[i % 2]} />
          ))}
          <rect x={x - r / 2} y={top - r * 1.6} width={8} height={8} fill="#ffffff" opacity={0.7} />
        </g>
      );
    };
    const cane = (x: number) => {
      const y = at(hills, x);
      return (
        <g key={x}>
          {range(12).map((i) => (
            <rect key={i} x={x} y={y - (i + 1) * 12} width={16} height={12} fill={i % 2 ? '#ffffff' : '#e8344a'} />
          ))}
          <rect x={x} y={y - 156} width={48} height={12} fill="#ffffff" />
          <rect x={x + 16} y={y - 156} width={16} height={12} fill="#e8344a" />
          <rect x={x + 40} y={y - 144} width={16} height={24} fill="#e8344a" />
          <rect x={x + 40} y={y - 120} width={16} height={12} fill="#ffffff" />
        </g>
      );
    };
    // A gingerbread house with icing on the roof.
    const house = (x: number) => {
      const y = at(hills, x);
      return (
        <g>
          <rect x={x - 80} y={y - 112} width={160} height={112} fill="#b8743e" />
          <rect x={x + 64} y={y - 112} width={16} height={112} fill="#9a5e30" />
          {range(6).map((i) => (
            <rect key={i} x={x - 104 + i * 16} y={y - 128 - i * 16} width={208 - i * 32} height={16} fill={i % 2 ? '#fff8f0' : '#8a4a2a'} />
          ))}
          {range(7).map((i) => (
            <rect key={i} x={x - 96 + i * 32} y={y - 120} width={8} height={8 + (i % 2) * 8} fill="#fff8f0" />
          ))}
          <rect x={x - 20} y={y - 56} width={40} height={56} fill="#6a3a22" />
          <rect x={x - 20} y={y - 60} width={40} height={6} fill="#fff8f0" />
          <rect x={x + 8} y={y - 32} width={6} height={6} fill="#ffe25a" />
          {[-56, 36].map((dx) => (
            <g key={dx}>
              <rect x={x + dx} y={y - 88} width={24} height={24} fill="#ffe8a0" />
              <rect x={x + dx} y={y - 92} width={24} height={6} fill="#fff8f0" />
            </g>
          ))}
          {['#e8344a', '#7ad0ff', '#8ae07a', '#ffe25a'].map((c, i) => (
            <rect key={c} x={x - 70 + i * 40} y={y - 108} width={8} height={8} fill={c} />
          ))}
        </g>
      );
    };
    return (
      <>
        {fluff(140, 230, 176, '#ffd0e6')}
        {fluff(980, 170, 208, '#cfe8ff')}
        {fluff(620, 300, 128, '#fff0c8')}
        {/* Strawberry and vanilla scoops, dripping. */}
        <Land h={back} step={64} fill="#f4a0c6" />
        {range(14).map((i) => {
          const x = snap(ctx.rand() * W);
          return <rect key={i} x={x} y={at(back, x, 64)} width={B} height={B * (1 + Math.floor(ctx.rand() * 3))} fill="#f4a0c6" />;
        })}
        <Land h={mid} step={48} fill="#f7ead2" />
        {range(12).map((i) => {
          const x = snap(ctx.rand() * W);
          return <rect key={i} x={x} y={at(mid, x, 48)} width={B} height={B * (1 + Math.floor(ctx.rand() * 2))} fill="#f7ead2" />;
        })}
        {lollipop(170, 1.7, ['#ff5c8a', '#fff4f8'])}
        {lollipop(470, 1.05, ['#7ad0ff', '#fff4f8'])}
        {cane(600)}
        {house(860)}
        {lollipop(1110, 1.4, ['#ffb84a', '#fff4f8'])}
        {cane(1250)}
        {lollipop(1340, 0.9, ['#b88aff', '#fff4f8'])}
        {/* Frosted cake underfoot. */}
        <Land h={hills} fill="#ff86bc" />
        <Layers h={hills} layers={[['#6e3c2a', B], ['#f6e4c8', 3 * B], ['#5a2e22', 4 * B]]} />
        {range(30).map((i) => {
          const x = snap(ctx.rand() * W);
          return <rect key={i} x={x} y={at(hills, x) + B} width={B} height={8 + Math.floor(ctx.rand() * 3) * 8} fill="#ff86bc" />;
        })}
        {range(46).map((i) => {
          const x = snap(ctx.rand() * W) + 4;
          return <rect key={i} x={x} y={at(hills, x) + 4} width={8} height={4} fill={pick(ctx.rand, ['#ffffff', '#7ad0ff', '#ffe25a', '#8ae07a'])} />;
        })}
        {range(6).map((i) => {
          const x = snap(80 + ctx.rand() * 1240);
          const c = pick(ctx.rand, ['#8ae07a', '#ffb84a', '#b88aff', '#ff5c8a']);
          const y = at(hills, x);
          return (
            <g key={i}>
              <rect x={x} y={y - 32} width={48} height={32} fill={c} />
              <rect x={x + 8} y={y - 48} width={32} height={16} fill={c} />
              <rect x={x + 12} y={y - 40} width={8} height={8} fill="#ffffff" opacity={0.6} />
            </g>
          );
        })}
        <Particles ctx={ctx} n={36} colors={['#ffffff', '#7ad0ff', '#ffe25a', '#8ae07a', '#ff5c8a']} kind="fall" size={6} />
      </>
    );
  },
};

export const aurora: SceneDef = {
  id: 'aurora',
  name: 'Northern lights',
  realm: 'dream',
  sky: ['#020812', '#0b2a3a'],
  draw: (ctx) => {
    const hills = ctx.walk(ridge(ctx.rand, 728, 12));
    const curtain = (base: number, color: string, i: number) => {
      const p = ctx.rand() * 9;
      const q = ctx.rand() * 9;
      return (
        <g key={i} {...anim(ctx, 'jn-sway', 7, 6)}>
          <defs>
            {/* Fades up from a bright hem, per column. */}
            <linearGradient id={`jn-aurora-${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity={0} />
              <stop offset="0.75" stopColor={color} stopOpacity={0.2} />
              <stop offset="1" stopColor={color} stopOpacity={0.45} />
            </linearGradient>
          </defs>
          {range(W / B).map((c) => {
            const x = c * B;
            const top = snap(base + Math.sin(x * 0.005 + p) * 70 + Math.sin(x * 0.016 + q) * 24);
            const h = snap(170 + Math.sin(x * 0.009 + q) * 80 + Math.sin(x * 0.031 + p) * 30);
            return (
              <g key={c}>
                <rect x={x} y={top - h} width={B} height={h} fill={`url(#jn-aurora-${i})`} />
                <rect x={x} y={top - 8} width={B} height={8} fill={color} opacity={0.3} />
              </g>
            );
          })}
        </g>
      );
    };
    const spike = (x: number, n: number) => {
      const y = at(hills, x);
      return (
        <g key={x}>
          {range(n).map((i) => {
            const w = Math.max(B, 64 - i * 8);
            return <rect key={i} x={snap(x - w / 2)} y={y - (i + 1) * 32} width={w} height={32} fill={i % 2 ? '#bfe6f6' : '#9fd4ee'} />;
          })}
          <rect x={x - 8} y={y - n * 32 - 24} width={16} height={24} fill="#dff4fc" />
        </g>
      );
    };
    const iglooX = 980;
    const iglooY = at(hills, iglooX);
    return (
      <>
        <Stars rand={ctx.rand} n={130} maxY={560} />
        {curtain(330, '#a46bff', 0)}
        {curtain(400, '#3cf0a0', 1)}
        {curtain(300, '#38d6d0', 2)}
        <Land h={ridge(ctx.rand, 560, 70, 64)} step={64} fill="#10283a" />
        <Land h={ridge(ctx.rand, 610, 40, 48)} step={48} fill="#0b1c2a" />
        {/* Frozen lake catching the lights. */}
        <rect x={0} y={636} width={W} height={120} fill="#0d2f42" />
        {range(22).map((i) => (
          <rect
            key={i}
            {...anim(ctx, 'jn-blink-slow', 5, 4)}
            x={snap(ctx.rand() * W)}
            y={snap(648 + ctx.rand() * 56)}
            width={B * (2 + Math.floor(ctx.rand() * 5))}
            height={4}
            fill={pick(ctx.rand, ['#3cf0a0', '#38d6d0', '#a46bff'])}
            opacity={0.5}
          />
        ))}
        {range(16).map((i) => {
          const x = snap(ctx.rand() * W);
          const s = 0.6 + ctx.rand() * 0.6;
          return (
            <g key={i} fill="#07141e">
              <rect x={x - 6} y={636 - 80 * s} width={12} height={80 * s} />
              {range(4).map((t) => (
                <rect key={t} x={x - (40 - t * 8) * s} y={636 - (24 + t * 18) * s} width={(80 - t * 16) * s} height={18 * s} />
              ))}
            </g>
          );
        })}
        <Land h={hills} fill="#eaf4fa" />
        <Layers h={hills} layers={[['#bccfdd', B], ['#8ea8bc', 3 * B]]} />
        {spike(180, 7)}
        {spike(250, 4)}
        {spike(1260, 9)}
        <Disc cx={iglooX} cy={iglooY} r={72} half fill="#f4fafd" />
        {range(3).map((i) => (
          <rect key={i} x={iglooX - 64 + i * 8} y={iglooY - 24 - i * 18} width={128 - i * 16} height={2} fill="#c8dce8" />
        ))}
        <rect x={iglooX - 16} y={iglooY - 40} width={32} height={40} fill="#1a2a38" />
        <rect {...anim(ctx, 'jn-blink-slow', 5, 2)} x={iglooX - 8} y={iglooY - 32} width={16} height={16} fill="#ffb84a" opacity={0.6} />
        <Particles ctx={ctx} n={26} colors={['#ffffff', '#dff4fc']} kind="fall" size={4} />
      </>
    );
  },
};

export const moonBase: SceneDef = {
  id: 'moon-base',
  name: 'Moon base',
  realm: 'dream',
  sky: ['#000004', '#0c0e24'],
  draw: (ctx) => {
    const hills = ctx.walk(ridge(ctx.rand, 732, 16));
    const domeX = 880;
    const domeY = at(hills, domeX);
    const rocketX = 1100;
    const rocketY = at(hills, rocketX);
    const mastX = 640;
    const mastY = at(hills, mastX);
    return (
      <>
        <Stars rand={ctx.rand} n={170} maxY={720} />
        {/* Home, far away; kept near the middle, as narrow windows crop the sides. */}
        <g transform="translate(140 0)">
          <Disc cx={300} cy={250} r={126} fill="#6ab0ff" opacity={0.15} />
          <Disc cx={300} cy={250} r={112} fill="#2f6cc0" />
          <Disc cx={262} cy={214} r={34} fill="#4fa05a" />
          <Disc cx={338} cy={290} r={26} fill="#5aae60" />
          <Disc cx={350} cy={196} r={18} fill="#4fa05a" />
          <rect x={220} y={252} width={104} height={8} fill="#ffffff" opacity={0.7} />
          <rect x={276} y={170} width={72} height={8} fill="#ffffff" opacity={0.6} />
          <Disc cx={340} cy={250} r={96} fill="#000418" opacity={0.3} />
        </g>
        {/* A ringed neighbour. */}
        <g transform="translate(-130 0)">
          <g {...anim(ctx, 'jn-float', 9, 4)}>
            <Disc cx={1120} cy={190} r={44} fill="#d8a868" />
            <rect x={1080} y={176} width={80} height={8} fill="#c08850" />
            <rect x={1044} y={194} width={152} height={8} fill="#f2dca8" />
            <rect x={1060} y={202} width={120} height={4} fill="#b89060" />
          </g>
        </g>
        <Particles ctx={ctx} n={4} colors={['#ffffff']} kind="fall" size={4} area={[200, 0, W, 300]} />
        <Land h={ridge(ctx.rand, 640, 48, 64)} step={64} fill="#3a3a48" />
        <Land h={ridge(ctx.rand, 690, 24, 48)} step={48} fill="#55556a" />
        <Land h={hills} fill="#a2a2ae" />
        <Layers h={hills} layers={[['#84848f', B], ['#6a6a76', 3 * B]]} />
        {range(8).map((i) => {
          const x = snap(40 + ctx.rand() * 1320);
          const w = snap(48 + ctx.rand() * 80);
          const y = at(hills, x);
          return (
            <g key={i}>
              <rect x={x} y={y + 4} width={w} height={8} fill="#70707c" />
              <rect x={x + 8} y={y + 12} width={w - 16} height={4} fill="#5c5c68" />
              <rect x={x - 8} y={y} width={8} height={4} fill="#c4c4ce" />
              <rect x={x + w} y={y} width={8} height={4} fill="#c4c4ce" />
            </g>
          );
        })}
        {/* Habitat dome with a little garden. */}
        <rect x={domeX - 104} y={domeY - 12} width={208} height={12} fill="#d0d6de" />
        <Disc cx={domeX} cy={domeY - 12} r={88} half fill="#8ad8ff" opacity={0.3} />
        {[-48, 0, 48].map((dx) => (
          <rect key={dx} x={domeX + dx - 2} y={domeY - 12 - Math.sqrt(88 * 88 - dx * dx)} width={4} height={Math.sqrt(88 * 88 - dx * dx)} fill="#d0d6de" opacity={0.7} />
        ))}
        <rect x={domeX - 40} y={domeY - 44} width={16} height={32} fill="#4fa05a" />
        <rect x={domeX - 48} y={domeY - 60} width={32} height={20} fill="#5fb866" />
        <rect x={domeX + 16} y={domeY - 28} width={40} height={16} fill="#7a5232" />
        <rect x={domeX + 20} y={domeY - 36} width={8} height={8} fill="#e8d04a" />
        <rect x={domeX + 40} y={domeY - 36} width={8} height={8} fill="#e86a8a" />
        {/* Antenna. */}
        <rect x={mastX - 4} y={mastY - 150} width={8} height={150} fill="#c4c8d0" />
        <rect x={mastX - 40} y={mastY - 150} width={80} height={8} fill="#c4c8d0" />
        <rect x={mastX - 32} y={mastY - 166} width={64} height={16} fill="#e0e4ea" />
        <rect {...anim(ctx, 'jn-blink', 2, 1)} x={mastX - 6} y={mastY - 182} width={12} height={12} fill="#ff4a4a" />
        {/* Rocket on its pad. */}
        <rect x={rocketX - 56} y={rocketY - 12} width={112} height={12} fill="#5c5c68" />
        <rect x={rocketX - 24} y={rocketY - 196} width={48} height={172} fill="#f2f2f6" />
        <rect x={rocketX + 12} y={rocketY - 196} width={12} height={172} fill="#d4d4de" />
        <rect x={rocketX - 16} y={rocketY - 220} width={32} height={24} fill="#e8344a" />
        <rect x={rocketX - 8} y={rocketY - 236} width={16} height={16} fill="#e8344a" />
        <rect x={rocketX - 12} y={rocketY - 160} width={24} height={24} fill="#4a90e8" />
        <rect x={rocketX - 8} y={rocketY - 156} width={8} height={8} fill="#bfe0ff" />
        <rect x={rocketX - 24} y={rocketY - 100} width={48} height={8} fill="#e8344a" />
        <rect x={rocketX - 48} y={rocketY - 72} width={24} height={60} fill="#e8344a" />
        <rect x={rocketX + 24} y={rocketY - 72} width={24} height={60} fill="#e8344a" />
        {/* A flag, very still. */}
        <rect x={420} y={at(hills, 420) - 104} width={6} height={104} fill="#e0e4ea" />
        <rect x={426} y={at(hills, 420) - 104} width={56} height={36} fill="#5a8ae8" />
        <rect x={438} y={at(hills, 420) - 96} width={20} height={20} fill="#ffffff" />
      </>
    );
  },
};

export const retroSunset: SceneDef = {
  id: 'retro-sunset',
  name: 'Retro sunset',
  realm: 'dream',
  sky: ['#14042e', '#ff5a8a'],
  draw: (ctx) => {
    const horizon = 584;
    ctx.walk(range(Math.ceil(W / 32) + 1).map(() => 728));
    const sunR = 168;
    const unit = 8;
    const peak = (x: number, w: number, h: number, i: number) => (
      <g key={i}>
        {range(Math.ceil(h / B)).map((r) => {
          const half = snap((w / 2) * ((r + 1) / Math.ceil(h / B)));
          return <rect key={r} x={x - half} y={horizon - h + r * B} width={half * 2} height={B} fill="#2a0a4a" />;
        })}
        <rect x={x - B / 2} y={horizon - h} width={B} height={4} fill="#ff6ad8" />
        {range(Math.ceil(h / B)).map((r) => {
          const half = snap((w / 2) * ((r + 1) / Math.ceil(h / B)));
          return (
            <g key={r} fill="#ff6ad8" opacity={0.85}>
              <rect x={x - half} y={horizon - h + r * B} width={4} height={B} />
              <rect x={x + half - 4} y={horizon - h + r * B} width={4} height={B} />
            </g>
          );
        })}
      </g>
    );
    const palm = (x: number, s: number) => {
      const base = 880;
      const cx = x + Math.round(Math.sin(13 * 0.22) * 28 * s) + 10 * s;
      const cy = base - 14 * 28 * s;
      return (
        <g key={x} fill="#0e0220">
          {range(14).map((i) => (
            <rect key={i} x={x + Math.round(Math.sin(i * 0.22) * 28 * s)} y={base - (i + 1) * 28 * s} width={20 * s} height={28 * s} />
          ))}
          {FRONDS.map(([dx, up], f) =>
            range(10).map((i) => {
              // Each segment reaches down to the next, so a drooping frond has no gaps.
              const y0 = -up * i * 9 + i * i * 1.4;
              const y1 = -up * (i + 1) * 9 + (i + 1) * (i + 1) * 1.4;
              return <rect key={`${f}-${i}`} x={cx + (dx * i * 15 - 10) * s} y={cy + Math.min(y0, y1) * s} width={20 * s} height={(Math.abs(y1 - y0) + 10 - i * 0.5) * s} />;
            }),
          )}
          <rect x={cx - 16 * s} y={cy - 8 * s} width={32 * s} height={24 * s} />
        </g>
      );
    };
    return (
      <>
        <Stars rand={ctx.rand} n={70} maxY={300} />
        {/* Striped sun. */}
        {range((2 * sunR) / unit).map((i) => {
          const y = -sunR + i * unit + unit / 2;
          const w = Math.round((2 * Math.sqrt(sunR * sunR - y * y)) / unit) * unit;
          const lower = i - sunR / unit;
          if (lower > 0 && lower % 5 >= 4 - Math.min(3, Math.floor(lower / 5))) return null;
          return <rect key={i} x={700 - w / 2} y={horizon - 120 - sunR + i * unit} width={w} height={unit} fill={mix('#ffe45c', '#ff2e88', i / ((2 * sunR) / unit))} />;
        })}
        {peak(260, 360, 150, 0)}
        {peak(470, 240, 96, 1)}
        {peak(1080, 420, 180, 2)}
        {peak(1290, 260, 104, 3)}
        {/* The grid, running off to the horizon. */}
        <rect x={0} y={horizon} width={W} height={H - horizon} fill="#170434" />
        <rect x={0} y={horizon} width={W} height={4} fill="#ff6ad8" />
        <g stroke="#ff4fd8" strokeWidth={3} opacity={0.75}>
          {range(11).map((k) => {
            const y = horizon + Math.round(((k + 1) / 11) ** 2 * (H - horizon));
            return <line key={k} x1={0} y1={y} x2={W} y2={y} />;
          })}
          {range(25).map((i) => (
            <line key={i} x1={700 + (i - 12) * 30} y1={horizon} x2={700 + (i - 12) * 260} y2={H} />
          ))}
        </g>
        <rect x={0} y={horizon} width={W} height={48} fill="#ff4fd8" opacity={0.12} />
        {palm(70, 1)}
        {palm(1300, 0.85)}
        <Particles ctx={ctx} n={14} colors={['#ffe45c', '#7af0ff']} kind="blink" size={4} area={[0, 60, W, 420]} />
      </>
    );
  },
};

export const lanternLake: SceneDef = {
  id: 'lantern-lake',
  name: 'Lantern festival',
  realm: 'dream',
  sky: ['#070a22', '#40265a'],
  draw: (ctx) => {
    const shore = 616;
    const hills = ctx.walk(ridge(ctx.rand, 744, 10));
    const pagoda = (x: number, s: number) => (
      <g key={x}>
        {range(4).map((t) => {
          const w = (176 - t * 36) * s;
          const y = shore - (t + 1) * 52 * s;
          return (
            <g key={t}>
              <rect x={x - w / 2 + 12 * s} y={y + 12 * s} width={w - 24 * s} height={40 * s} fill="#24142a" />
              {range(Math.max(1, 3 - t)).map((wi) => (
                <rect
                  key={wi}
                  x={x - ((Math.max(1, 3 - t) - 1) * 28 * s) / 2 + wi * 28 * s - 6 * s}
                  y={y + 24 * s}
                  width={12 * s}
                  height={16 * s}
                  fill="#ffb84a"
                />
              ))}
              <rect x={x - w / 2 - 8 * s} y={y} width={w + 16 * s} height={12 * s} fill="#5a1e2e" />
              <rect x={x - w / 2 - 16 * s} y={y - 8 * s} width={12 * s} height={12 * s} fill="#5a1e2e" />
              <rect x={x + w / 2 + 4 * s} y={y - 8 * s} width={12 * s} height={12 * s} fill="#5a1e2e" />
            </g>
          );
        })}
        <rect x={x - 3 * s} y={shore - 4 * 52 * s - 48 * s} width={6 * s} height={48 * s} fill="#5a1e2e" />
      </g>
    );
    const lantern = (i: number) => {
      const near = ctx.rand();
      const s = 0.5 + near * 0.8;
      const x = snap(ctx.rand() * W);
      const y = 180 + ctx.rand() * 460;
      return (
        <g key={i} {...anim(ctx, 'jn-rise', 22, 18)}>
          <g transform={`translate(${x} ${y}) scale(${s})`} opacity={0.55 + near * 0.45}>
            <rect x={-14} y={-14} width={44} height={48} fill="#ffb050" opacity={0.16} />
            <rect x={0} y={0} width={16} height={20} fill="#ff9a3a" />
            <rect x={0} y={0} width={16} height={4} fill="#c8542a" />
            <rect x={4} y={20} width={8} height={4} fill="#fff0a0" />
            <rect x={10} y={4} width={4} height={12} fill="#ffc870" />
          </g>
        </g>
      );
    };
    return (
      <>
        <Stars rand={ctx.rand} n={70} maxY={420} />
        <rect x={1040} y={150} width={88} height={88} fill="#f6eccf" />
        <rect x={1060} y={178} width={20} height={20} fill="#ddd2b4" />
        <rect x={1096} y={210} width={16} height={16} fill="#ddd2b4" />
        <Land h={ridge(ctx.rand, 540, 60, 64)} step={64} fill="#221c40" />
        <Land h={ridge(ctx.rand, 590, 36, 48)} step={48} fill="#191434" />
        {pagoda(460, 1)}
        {pagoda(640, 0.6)}
        <rect x={0} y={shore} width={W} height={16} fill="#110e26" />
        {/* The lake, with the moon and lanterns in it. */}
        <rect x={0} y={shore + 16} width={W} height={H - shore - 16} fill="#141a3e" />
        {range(7).map((r) => (
          <rect
            key={r}
            {...anim(ctx, 'jn-blink-slow', 4, 3)}
            x={1084 - (40 - r * 4) + (r % 2) * 8}
            y={shore + 24 + r * 14}
            width={(40 - r * 4) * 2}
            height={6}
            fill="#f6eccf"
            opacity={0.35}
          />
        ))}
        {range(26).map((i) => (
          <rect key={i} x={snap(ctx.rand() * W)} y={snap(shore + 24 + ctx.rand() * 90)} width={B * (1 + Math.floor(ctx.rand() * 3))} height={4} fill="#2a3468" />
        ))}
        {range(12).map((i) => (
          <rect key={i} {...anim(ctx, 'jn-blink', 3, 3)} x={snap(ctx.rand() * W)} y={snap(shore + 28 + ctx.rand() * 80)} width={8} height={4} fill="#ffb050" opacity={0.7} />
        ))}
        {range(22).map(lantern)}
        <Land h={hills} fill="#22402c" />
        <Layers h={hills} layers={[['#172c20', B], ['#10201a', 3 * B]]} />
        {[200, 1160].map((x) => {
          const y = at(hills, x);
          return (
            <g key={x}>
              <rect x={x - 16} y={y - 24} width={32} height={24} fill="#6a6a72" />
              <rect x={x - 12} y={y - 48} width={24} height={24} fill="#7a7a82" />
              <rect {...anim(ctx, 'jn-blink-slow', 5, 2)} x={x - 6} y={y - 42} width={12} height={12} fill="#ffc870" />
              <rect x={x - 24} y={y - 60} width={48} height={12} fill="#5a5a62" />
              <rect x={x - 8} y={y - 72} width={16} height={12} fill="#5a5a62" />
            </g>
          );
        })}
        {(() => {
          const x = 1300;
          const y = at(hills, x);
          return (
            <g>
              <rect x={x - 10} y={y - 120} width={20} height={120} fill="#3a2420" />
              <rect x={x - 10} y={y - 92} width={56} height={14} fill="#3a2420" />
              <rect x={x - 120} y={y - 200} width={240} height={72} fill="#a8243a" />
              <rect x={x - 88} y={y - 236} width={176} height={40} fill="#c83a48" />
              <rect x={x - 40} y={y - 256} width={80} height={24} fill="#d85060" />
            </g>
          );
        })()}
        <Particles ctx={ctx} n={18} colors={['#c83a48', '#e86a58']} kind="fall" size={6} area={[1000, 400, W, 880]} />
      </>
    );
  },
};

export const cloudKingdom: SceneDef = {
  id: 'cloud-kingdom',
  name: 'Cloud kingdom',
  realm: 'dream',
  sky: ['#5aa6f8', '#ffe8cc'],
  sun: { x: 1060, y: 140, size: 88, color: '#fff6d0' },
  draw: (ctx) => {
    const hills = ctx.walk(ridge(ctx.rand, 728, 16));
    const back = ridge(ctx.rand, 604, 28, 48);
    const castleX = 700;
    const base = at(back, castleX, 48) + 8;
    const tower = (x: number, h: number, w: number) => (
      <g key={x}>
        <rect x={x - w / 2} y={base - h} width={w} height={h} fill="#f6ecd4" />
        <rect x={x + w / 2 - 8} y={base - h} width={8} height={h} fill="#e2d4b4" />
        {range(Math.ceil(w / 2 / 8)).map((i) => (
          <rect key={i} x={x - w / 2 - 4 + i * 8} y={base - h - 16 - i * 12} width={w + 8 - i * 16} height={12} fill={i % 2 ? '#f2c64e' : '#e4ae3a'} />
        ))}
        <rect x={x - 2} y={base - h - 16 - Math.ceil(w / 2 / 8) * 12 - 36} width={4} height={36} fill="#c09060" />
        <rect {...anim(ctx, 'jn-sway', 3, 2)} x={x + 2} y={base - h - 16 - Math.ceil(w / 2 / 8) * 12 - 36} width={24} height={14} fill="#ff6a8a" />
        <rect x={x - 8} y={base - h + 32} width={16} height={24} fill="#7ab0e8" />
      </g>
    );
    const balloon = (x: number, y: number, s: number, colors: [string, string]) => (
      <g key={x} {...anim(ctx, 'jn-float', 6, 4)}>
        {range(10).map((i) => {
          const yy = -40 + i * 8 + 4;
          const w = Math.round((2 * Math.sqrt(Math.max(0, 1600 - yy * yy)) * (i < 6 ? 1 : 1 - (i - 5) * 0.12)) / 8) * 8;
          return (
            <g key={i}>
              <rect x={x - (w / 2) * s} y={y + (i * 8 - 40) * s} width={w * s} height={8 * s} fill={colors[0]} />
              <rect x={x - (w / 6) * s} y={y + (i * 8 - 40) * s} width={(w / 3) * s} height={8 * s} fill={colors[1]} />
            </g>
          );
        })}
        <rect x={x - 12 * s} y={y + 52 * s} width={2 * s} height={14 * s} fill="#6a4a2a" />
        <rect x={x + 10 * s} y={y + 52 * s} width={2 * s} height={14 * s} fill="#6a4a2a" />
        <rect x={x - 14 * s} y={y + 64 * s} width={28 * s} height={18 * s} fill="#9a6a3a" />
      </g>
    );
    return (
      <>
        {['#ff6a6a', '#ffb44a', '#ffe45a', '#6ad66a', '#5aa6ff', '#a87aff'].map((c, i) => (
          <Arc key={c} cx={700} cy={760} r={560 - i * 24} thick={24} fill={c} opacity={0.45} />
        ))}
        {balloon(250, 300, 1.2, ['#ff6a6a', '#ffe45a'])}
        {balloon(1210, 380, 0.8, ['#5aa6ff', '#ffffff'])}
        <g opacity={0.75}>
          <Island x={1000} y={300} w={128} grass="#7ad05a" dirt="#a87a4a" rock="#d8d8e8" />
        </g>
        <Land h={back} step={48} fill="#fdfaff" />
        {range(10).map((i) => {
          const x = snap(ctx.rand() * W);
          const w = snap(48 + ctx.rand() * 80);
          return <rect key={i} x={x} y={at(back, x, 48) - B} width={w} height={B + 4} fill="#fdfaff" />;
        })}
        {/* Golden castle. */}
        <rect x={castleX - 120} y={base - 140} width={240} height={140} fill="#f6ecd4" />
        <rect x={castleX + 104} y={base - 140} width={16} height={140} fill="#e2d4b4" />
        {range(8).map((i) => (
          <rect key={i} x={castleX - 120 + i * 32} y={base - 156} width={16} height={16} fill="#f6ecd4" />
        ))}
        <Disc cx={castleX} cy={base - 8} r={32} half fill="#b07a40" />
        <rect x={castleX - 32} y={base - 8} width={64} height={8} fill="#b07a40" />
        {[-72, 72].map((dx) => (
          <rect key={dx} x={castleX + dx - 10} y={base - 108} width={20} height={28} fill="#7ab0e8" />
        ))}
        {tower(castleX - 144, 200, 56)}
        {tower(castleX + 144, 200, 56)}
        {tower(castleX, 260, 72)}
        <Land h={back.map((v) => v + 40)} step={48} fill="#eef0fc" />
        {/* Clouds underfoot. */}
        <Land h={hills} fill="#ffffff" />
        <Layers h={hills} layers={[['#eef1fc', B], ['#dfe5f8', 3 * B], ['#ccd6f2', 5 * B]]} />
        {range(16).map((i) => {
          const x = snap(ctx.rand() * W);
          const w = snap(48 + ctx.rand() * 112);
          return (
            <g key={i}>
              <rect x={x} y={at(hills, x) - B} width={w} height={B} fill="#ffffff" />
              <rect x={x + B} y={at(hills, x) - 2 * B} width={Math.max(B, w - 3 * B)} height={B} fill="#ffffff" />
              <rect x={x + B} y={at(hills, x) + 3 * B + 8} width={w} height={8} fill="#eef1fc" />
            </g>
          );
        })}
        <Particles ctx={ctx} n={22} colors={['#fff6a0', '#ffffff']} kind="blink" size={6} area={[0, 120, W, 700]} />
      </>
    );
  },
};
