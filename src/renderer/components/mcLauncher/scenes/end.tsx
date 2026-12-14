import { B, H, W, Island, Land, Particles, Stars, at, range, snap, type SceneDef } from './kit';

/* The End: a dark void with stars, no clock and no weather. */

const endIsland = (centre: number, top: number, width: number) =>
  range(Math.ceil(W / 32) + 1).map((i) => {
    const d = Math.abs(i * 32 - centre) / width;
    return d > 1 ? H + 120 : snap(top + d * d * 120);
  });

export const theEnd: SceneDef = {
  id: 'the-end',
  name: 'The End',
  realm: 'end',
  sky: ['#05030a', '#1c1030'],
  draw: (ctx) => {
    const island = ctx.walk(endIsland(600, 660, 600));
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

export const endCity: SceneDef = {
  id: 'end-city',
  name: 'End city',
  realm: 'end',
  sky: ['#08050e', '#241838'],
  draw: (ctx) => {
    const island = ctx.walk(endIsland(760, 690, 520));
    const tower = (x: number, floors: number) => {
      const base = at(island, x + 48);
      return (
        <g key={x}>
          {range(floors).map((f) => (
            <g key={f}>
              <rect x={x - (f % 2) * 16} y={base - (f + 1) * 96} width={96 + (f % 2) * 32} height={96} fill={f % 2 ? '#b48ab4' : '#a676a6'} />
              <rect x={x - (f % 2) * 16} y={base - (f + 1) * 96} width={96 + (f % 2) * 32} height={8} fill="#8a5a8a" />
              <rect x={x + 36} y={base - (f + 1) * 96 + 32} width={24} height={32} fill="#2a1a3a" />
            </g>
          ))}
          <rect x={x + 40} y={base - floors * 96 - 48} width={16} height={48} fill="#e8dcc8" />
          <rect className={ctx.animated ? 'jn-blink-slow' : undefined} x={x + 40} y={base - floors * 96 - 64} width={16} height={16} fill="#f0e0ff" />
        </g>
      );
    };
    return (
      <>
        <Stars rand={ctx.rand} n={110} color="#e8d8ff" maxY={640} />
        {/* End ship floating by. */}
        <g className={ctx.animated ? 'jn-float' : undefined}>
          <polygon points="140,300 460,300 420,340 180,340" fill="#a676a6" />
          <rect x={290} y={180} width={12} height={120} fill="#3a2a3a" />
          <rect x={240} y={200} width={110} height={64} fill="#e8dcc8" opacity={0.85} />
          <rect x={430} y={288} width={40} height={16} fill="#2a1a3a" />
        </g>
        <Land h={island} fill="#dcdaa2" />
        <Land h={island.map((v) => v + B)} fill="#bcba86" />
        {tower(620, 4)}
        {tower(900, 3)}
        {range(10).map((i) => {
          const x = snap(400 + ctx.rand() * 720);
          return (
            <g key={i}>
              <rect x={x} y={at(island, x) - 48} width={8} height={48} fill="#7a4a8a" />
              <rect x={x - 8} y={at(island, x) - 56} width={24} height={12} fill="#c8a0d8" />
            </g>
          );
        })}
        <Particles ctx={ctx} n={24} colors={['#c050f0', '#e090ff']} kind="rise" size={4} area={[300, 300, 1200, 860]} />
      </>
    );
  },
};
