import React, { useEffect, useRef, useState } from 'react';
import { P } from './BotModel';
import { Pixels } from './Props';
import type { Spot } from './BotActor';

type Kind = 'birds' | 'star' | 'bee' | 'bat' | 'chicken' | 'pig' | 'sheep' | 'rabbit';
type Visit = { id: number; kind: Kind; y: number; left: boolean };

const GROUND: Kind[] = ['chicken', 'pig', 'sheep', 'rabbit'];
/** Walking speed of the animals, world units per second. */
const SPEED = 16;

// Side views facing right, in the game's colours.
const SPRITES: Record<Exclude<Kind, 'birds' | 'star'>, { rows: string[]; colors: Record<string, string>; px: number }> = {
  chicken: {
    rows: ['....ww..', '....wkwr', '....wwoo', 'ww..wwr.', 'wwwwww..', 'wwwwww..', '.wwww...', '..o.o...'],
    colors: { w: '#f4f4f4', k: '#222222', o: '#e8a020', r: '#d83030' },
    px: 1.5 * P,
  },
  pig: {
    rows: ['........pppp', '........pkpp', 'ppppppppppPP', 'ppppppppppPP', 'pppppppppp..', 'pppppppppp..', '.pp.....pp..', '.pp.....pp..'],
    colors: { p: '#f0a0a8', P: '#d87888', k: '#222222' },
    px: 1.5 * P,
  },
  sheep: {
    rows: ['.........ww.', 'wwwwwwwwwffk', 'wwwwwwwwwfff', 'wwwwwwwwwff.', 'wwwwwwwww...', 'wwwwwwwww...', '.ff....ff...', '.ff....ff...'],
    colors: { w: '#ececec', f: '#d8c0a0', k: '#222222' },
    px: 1.5 * P,
  },
  rabbit: {
    rows: ['....b.b.', '....b.b.', '...bbbb.', '...bbkbp', 'bbbbbbb.', 'bbbbbbb.', '.bb.bb..'],
    colors: { b: '#a87850', k: '#222222', p: '#f0b0b0' },
    px: 1.2 * P,
  },
  bee: {
    rows: ['..ww..', '..ww..', 'ykyky.', 'ykykyk', 'ykyky.'],
    colors: { y: '#f0c030', k: '#2a2010', w: '#e8f4ff' },
    px: 1.2 * P,
  },
  bat: {
    rows: ['k......k', 'kk.kk.kk', '.kkkkkk.', '..k..k..'],
    colors: { k: '#2a2430' },
    px: 1.5 * P,
  },
};

const between = (min: number, max: number) => min + Math.random() * (max - min);

/** A visitor's picture, turned the way it goes. */
const Sprite: React.FC<{ kind: keyof typeof SPRITES; left: boolean; className?: string }> = ({ kind, left, className }) => {
  const { rows, colors, px } = SPRITES[kind];
  return (
    <div style={left ? { transform: 'scaleX(-1)' } : undefined}>
      <Pixels rows={rows} colors={colors} px={px} className={className} />
    </div>
  );
};

/** An animal walking along the ground, over every bump, then gone. */
const Walker: React.FC<{ visit: Visit; ground: Spot[]; active: boolean; onDone: () => void }> = ({ visit, ground, active, onDone }) => {
  const ref = useRef<HTMLDivElement>(null);
  const anim = useRef<Animation>();
  useEffect(() => {
    const path = visit.left ? [...ground].reverse() : ground;
    const length = Math.abs(path[path.length - 1].x - path[0].x);
    const frames = path.map((s, i) => ({
      transform: `translate(${s.x}px, ${s.y}px)`,
      opacity: i === 0 || i === path.length - 1 ? 0 : 1,
    }));
    anim.current = ref.current?.animate(frames, { duration: (length / SPEED) * 1000, easing: 'linear', fill: 'forwards' });
    if (anim.current) anim.current.onfinish = onDone;
    return () => anim.current?.cancel();
  }, []);
  useEffect(() => {
    if (active) anim.current?.play();
    else anim.current?.pause();
  }, [active]);
  const sprite = SPRITES[visit.kind as keyof typeof SPRITES];
  const width = sprite.rows[0].length * sprite.px;
  const height = sprite.rows.length * sprite.px;
  return (
    <div ref={ref} aria-hidden className="jn-visitor" style={{ opacity: 0 }}>
      <div data-world="visitor" className="jn-critter" style={{ left: -width / 2, top: -height }}>
        <Sprite kind={visit.kind as keyof typeof SPRITES} left={visit.left} className={visit.kind === 'rabbit' ? 'jn-hopping' : 'jn-waddle'} />
      </div>
    </div>
  );
};

/** Something crossing the sky: birds, a bee or a bat, or a shooting star. */
const Flyer: React.FC<{ visit: Visit; onDone: () => void }> = ({ visit, onDone }) => {
  const critter = visit.kind === 'bee' || visit.kind === 'bat' ? visit.kind : undefined;
  return (
    <div
      aria-hidden
      className={`jn-event jn-${visit.kind}${visit.left ? ' jn-backwards' : ''}`}
      style={{ top: visit.y }}
      onAnimationEnd={(e) => e.target === e.currentTarget && onDone()}
    >
      {visit.kind === 'birds' &&
        [0, 1, 2].map((i) => (
          <svg key={i} className="jn-bird" width={24} height={12} style={{ left: i * 28, top: (i % 2) * 14, animationDelay: `${-i * 0.15}s` }}>
            <rect x={0} y={0} width={8} height={4} fill="#26262e" />
            <rect x={8} y={4} width={8} height={4} fill="#26262e" />
            <rect x={16} y={0} width={8} height={4} fill="#26262e" />
          </svg>
        ))}
      {critter && (
        <div className="jn-flutter">
          <div data-world="visitor" className="jn-critter">
            <Sprite kind={critter} left={visit.left} />
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * Now and then a visitor: birds or a bee crossing the sky by day, a bat or a
 * shooting star at night, or an animal wandering along the ground. One at a
 * time, and rarely, so the world feels alive without pulling at the eye.
 */
const Visitors: React.FC<{ time?: 'day' | 'night'; ground?: Spot[]; active: boolean }> = ({ time, ground, active }) => {
  const [visit, setVisit] = useState<Visit>();
  const walkable = !!ground && ground.length >= 8;
  useEffect(() => {
    if (!active || !time || visit) return;
    const timer = setTimeout(
      () => {
        const pool: Kind[] = time === 'night' ? ['star', 'star', 'bat'] : ['birds', 'bee', ...(walkable ? GROUND : [])];
        const kind = pool[Math.floor(Math.random() * pool.length)];
        setVisit({ id: Date.now(), kind, y: kind === 'bee' ? between(380, 520) : between(140, 340), left: Math.random() < 0.5 });
      },
      between(20_000, 70_000),
    );
    return () => clearTimeout(timer);
  }, [active, time, visit, walkable]);
  // The ground went away (another world) before the animal set off.
  useEffect(() => {
    if (visit && GROUND.includes(visit.kind) && !walkable) setVisit(undefined);
  }, [visit, walkable]);
  if (!visit) return null;
  const done = () => setVisit(undefined);
  return GROUND.includes(visit.kind) ? (
    walkable && <Walker key={visit.id} visit={visit} ground={ground} active={active} onDone={done} />
  ) : (
    <Flyer key={visit.id} visit={visit} onDone={done} />
  );
};

export default Visitors;
