import React from 'react';
import type { BotActivity } from '../../bot/useBotActivity';
import { P } from './BotModel';

/** What a bot acts out in the world. */
export type Doing = 'mine' | 'chop' | 'fish' | 'fight' | 'farm' | 'build' | 'trade' | 'afk' | 'work';

const KINDS = new Set<string>(['mine', 'chop', 'fish', 'fight', 'farm', 'build', 'trade', 'afk']);
const BY_NAME: [RegExp, Doing][] = [
  [/\bafk\b/i, 'afk'],
  [/fish/i, 'fish'],
  [/\bmin(e|er|ing)\b|\bdig|\bores?\b/i, 'mine'],
  [/wood|lumber|chop|tree|\blogs?\b/i, 'chop'],
  [/farm|crop|harvest|wheat|sugar ?cane/i, 'farm'],
  [/fight|pvp|kill|grind|mob|attack/i, 'fight'],
  [/build|schematic/i, 'build'],
  [/trade|shop|sell|buy|auction|market/i, 'trade'],
];
const BY_ITEM: [RegExp, Doing][] = [
  [/pickaxe$/, 'mine'],
  [/_axe$/, 'chop'],
  [/fishing_rod$/, 'fish'],
  [/(sword|bow|crossbow|trident|mace)$/, 'fight'],
  [/_hoe$/, 'farm'],
];
const byName = (text: string | undefined) => (text ? BY_NAME.find(([re]) => re.test(text))?.[1] : undefined);

/**
 * What a running plugin has the bot doing, or undefined when nothing runs: the
 * BotMachine task's own `activity` first, then a guess from the task name, the
 * plugin name and the item in hand.
 */
export const doingOf = (pluginName: string, activity: BotActivity | null, held: string | undefined): Doing | undefined => {
  if (pluginName === 'chat' && !activity) return undefined;
  if (activity && activity.state !== 'running') return undefined;
  const task = activity?.tasks[activity.active];
  if (task?.activity && KINDS.has(task.activity)) return task.activity as Doing;
  return (
    byName(task?.name) ??
    byName(activity?.name) ??
    byName(pluginName) ??
    (held ? BY_ITEM.find(([re]) => re.test(held))?.[1] : undefined) ??
    'work'
  );
};

/** Pixel art from rows of palette keys; '.' is empty. */
export const Pixels: React.FC<{ rows: string[]; colors: Record<string, string>; px: number; className?: string; style?: React.CSSProperties }> = ({
  rows,
  colors,
  px,
  className,
  style,
}) => (
  <svg className={className} width={rows[0].length * px} height={rows.length * px} viewBox={`0 0 ${rows[0].length} ${rows.length}`} shapeRendering="crispEdges" style={style}>
    {rows.flatMap((row, y) => [...row].map((c, x) => (colors[c] ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={colors[c]} /> : null)))}
  </svg>
);

// Artwork, in the game's colours.
const ORE = ['ssdsssds', 'scksssss', 'sskssdcs', 'dsssssks', 'sssdssss', 'sckssscs', 'sskdsdks', 'ssssssss'];
const LOG = ['bnbbbnbb', 'bnbbbnbn', 'bbbnbbbn', 'nbbnbbbb', 'nbbbbnbb', 'bbnbbnbb', 'bbnbbbbn', 'bnbbbnbn'];
const CRACK = ['........', '...x....', '..xx..x.', '....xx..', '.x..x...', '..xx.x..', '.....x..', '........'];
const TABLE = ['tttttttt', 'tdttdttd', 'dddddddd', 'dggddbbd', 'dggdbbdd', 'dddddddd', 'dbddddbd', 'dbddddbd'];
const CHEST = ['dddddddd', 'dccccccd', 'dccccccd', 'dddllddd', 'dccccccd', 'dccccccd', 'dccccccd', 'dddddddd'];
const PLANKS = ['pppppppp', 'pppqpppp', 'qqqqqqqq', 'pppppqpp', 'pppppppp', 'qqqqqqqq', 'ppqppppp', 'pppppppp'];
const EMERALD = ['.ee.', 'eeef', 'eeef', '.ef.'];
const WHEAT = ['.y..y..y', 'yy.yy.yy', '.y..y..y', '.g..g..g', 'gg.gg.gg', '.g..g..g'];
const ZOMBIE = [
  '.gggggg.', '.gggggg.', '.kggggk.', '.gggggg.', '.ggGGgg.', 'gccccccg', 'gccccccg', 'gccccccg',
  'gccccccg', '.cccccc.', '.bbbbbb.', '.bbbbbb.', '.bb..bb.', '.bb..bb.', '.bb..bb.', '.GG..GG.',
];
const ZED = ['zzzz', '..z.', '.z..', 'zzzz'];

const C = {
  s: '#8a8a8a', d: '#6e6e6e', c: '#5de2e0', k: '#2fa8a8', b: '#6b4f2a', n: '#54391c', x: '#1c1c1c',
  t: '#a5824d', g: '#8a8a8a', p: '#b8945f', q: '#9c7a48', e: '#17dd62', f: '#0a8a3a', y: '#d8b440', z: '#e8eef8',
};
const TABLE_C = { t: '#a5824d', d: '#6b4f2a', g: '#9a9a9a', b: '#3a2a14' };
const CHEST_C = { d: '#5a3a17', c: '#9c6b30', l: '#c8c8c8' };
const WHEAT_C = { y: '#d8b440', g: '#5a9a2a' };
const ZOMBIE_C = { g: '#5f9a4a', G: '#4a7a38', k: '#1a1a1a', c: '#2aa0a8', b: '#3a3a9a' };

const BLOCK = 14 * P;
const at = (left: number, bottom = 0): React.CSSProperties => ({ left, bottom });

/** A block that cracks under the swings and throws chips, then is whole again. */
const Breaking: React.FC<{ rows: string[]; chips: string[] }> = ({ rows, chips }) => (
  <div className="jn-prop" style={{ ...at(10 * P), width: BLOCK, height: BLOCK }}>
    <Pixels rows={rows} colors={C} px={BLOCK / 8} />
    <Pixels rows={CRACK} colors={C} px={BLOCK / 8} className="jn-crack" style={{ position: 'absolute', inset: 0 }} />
    <span className="jn-chips" style={{ left: 0, top: BLOCK / 2 }}>
      {[-10, -4, 3, -8].map((dx, i) => (
        <i key={i} style={{ background: chips[i % chips.length], '--dx': `${dx}px`, '--dy': `${-8 - i * 3}px` } as React.CSSProperties} />
      ))}
    </span>
  </div>
);

/** The prop beside a busy bot; it stands to the bot's right, where the bot faces. */
export const Prop: React.FC<{ doing: Doing }> = ({ doing }) => {
  switch (doing) {
    case 'mine':
      return <Breaking rows={ORE} chips={['#8a8a8a', '#5de2e0']} />;
    case 'chop':
      return <Breaking rows={LOG} chips={['#6b4f2a', '#b8945f']} />;
    case 'work':
      return (
        <div className="jn-prop" style={at(10 * P)}>
          <Pixels rows={TABLE} colors={TABLE_C} px={BLOCK / 8} />
        </div>
      );
    case 'trade':
      return (
        <div className="jn-prop" style={at(10 * P)}>
          <Pixels rows={CHEST} colors={CHEST_C} px={BLOCK / 8} />
          <Pixels rows={EMERALD} colors={C} px={P * 1.5} className="jn-emerald" style={{ position: 'absolute', left: BLOCK / 2 - 3 * P, top: -6 * P }} />
        </div>
      );
    case 'build':
      return (
        <div className="jn-prop jn-stack" style={{ ...at(10 * P), width: BLOCK, height: BLOCK * 2 }}>
          {[0, 1].map((i) => (
            <Pixels key={i} rows={PLANKS} colors={C} px={BLOCK / 8} style={{ position: 'absolute', left: 0, bottom: i * BLOCK, animationDelay: `${i * 1.2}s` }} />
          ))}
        </div>
      );
    case 'farm':
      return (
        <div className="jn-prop" style={at(8 * P)}>
          <Pixels rows={WHEAT} colors={WHEAT_C} px={3 * P} className="jn-grow" />
          <div style={{ height: 2 * P, background: '#5a3a1e' }} />
        </div>
      );
    case 'fight':
      return (
        <div className="jn-prop jn-mob" style={at(13 * P)}>
          <Pixels rows={ZOMBIE} colors={ZOMBIE_C} px={2 * P} />
        </div>
      );
    case 'fish':
      return (
        <>
          <div className="jn-prop" style={{ ...at(9 * P, -1 * P), width: 30 * P, height: 3 * P, background: '#3a62c8', boxShadow: `inset 0 ${P}px 0 #6a92e8` }} />
          <span className="jn-line" style={{ left: 7 * P, bottom: 17 * P, width: 26 * P }} />
          <span className="jn-bobber" style={{ left: 27 * P, bottom: 1 * P, width: 2 * P, height: 3 * P }} />
        </>
      );
    case 'afk':
      return (
        <span className="jn-zzz" style={{ left: 7 * P, bottom: 22 * P }}>
          {[0, 1, 2].map((i) => (
            <Pixels key={i} rows={ZED} colors={C} px={P * (0.8 + i * 0.25)} style={{ animationDelay: `${i * 0.9}s` }} />
          ))}
        </span>
      );
    default:
      return null;
  }
};
