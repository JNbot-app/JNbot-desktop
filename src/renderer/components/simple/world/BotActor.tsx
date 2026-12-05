import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Flex, Popover, Typography, theme } from 'antd';
import type { ActiveBotsType } from '../../../../main/src/types';
import type { InfoData } from '../../bot/types';
import botEvents from '../../../utils/botEvents';
import useBotActivity, { type BotActivity } from '../../bot/useBotActivity';
import { LuLogOut } from 'react-icons/lu';
import { setSelectedBot, useSettingsStore, selectMacroById } from '../../../redux/settings';
import { stopBot } from '../../bot/activeBotList/botActionConfigs';
import BotTasks from '../BotTasks';
import ScriptArt from '../../general/ScriptArt';
import { useDoing } from '../BotStage';
import { Press, Skin } from '../ui';
import BotModel, { P } from './BotModel';
import { Prop, doingOf, type Doing } from './Props';

type Bot = ActiveBotsType[number];
export type Spot = { x: number; y: number };

/** Walking speed, world units per second. */
const SPEED = 24;
/** A bot with nothing to do sits down after this long. */
const IDLE_SIT_MS = 45_000;
/** Camera a little above the bots, so their heads show some top. */
const TILT = 'rotateX(-12deg)';

type ActorInfo = Pick<InfoData, 'health' | 'held' | 'armor'>;

/** Live health (to flinch when hurt), held item and armor of one bot. */
const useActorInfo = (botId: number, online: boolean) => {
  const [info, setInfo] = useState<ActorInfo>({});
  useEffect(() => {
    if (!online) return;
    const unsub = botEvents.subscribe(
      botId,
      'info',
      ({ health, held, armor }: InfoData) =>
        setInfo((prev) =>
          prev.health === health && prev.held === held && String(prev.armor) === String(armor) ? prev : { health, held, armor },
        ),
      { throttle: 1000, ignorePrevious: true },
    );
    botEvents.action(botId, 'infoPacket');
    return unsub;
  }, [botId, online]);
  return info;
};

/** A one-shot flag that clears itself, for short reactions (hurt, kicked, done). */
const usePulse = (ms: number) => {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setOn(false), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return [on, () => setOn(true)] as const;
};

/** What the bot acts out: its plugin's work, or sitting down after a while with nothing to do. */
const useActing = (bot: Bot, activity: BotActivity | null, held: string | undefined, online: boolean): Doing | undefined => {
  const busy = online ? doingOf(bot.SCRIPT_NAME, activity, held) : undefined;
  const [bored, setBored] = useState(false);
  useEffect(() => {
    setBored(false);
    if (!online || busy) return;
    const timer = setTimeout(() => setBored(true), IDLE_SIT_MS);
    return () => clearTimeout(timer);
  }, [online, busy]);
  return busy ?? (bored ? 'afk' : undefined);
};

const BURST = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
  const a = (i / 8) * Math.PI * 2;
  return { dx: Math.round(Math.cos(a) * 18), dy: Math.round(Math.sin(a) * 18) };
});

/** Small squares flying out: smoke when kicked or gone, dust on landing, sparkles on joining, colours when a task is done. */
const Burst: React.FC<{ colors: string[]; y: number; dust?: boolean }> = ({ colors, y, dust }) => (
  <span aria-hidden className={dust ? 'jn-burst jn-dust' : 'jn-burst'} style={{ top: y }}>
    {BURST.map((b, i) => (
      <i key={i} style={{ background: colors[i % colors.length], '--dx': `${b.dx}px`, '--dy': `${b.dy}px` } as React.CSSProperties} />
    ))}
  </span>
);

/** Who the bot is, what runs it and every step it takes, live; open its page or send it away. */
const BotCard: React.FC<{ bot: Bot; activity: BotActivity | null; focused: boolean; onOpen: () => void }> = ({ bot, activity, focused, onOpen }) => {
  const { token } = theme.useToken();
  const doing = useDoing(bot, activity);
  const plugin = useSettingsStore(selectMacroById(bot.PLUGIN_ID));
  const name = plugin?.name ?? bot.SCRIPT_NAME;
  return (
    <Flex vertical gap={token.marginSM} style={{ width: 260 }}>
      <Flex align="center" gap={token.marginSM} style={{ minWidth: 0 }}>
        <Skin username={bot.username} size={40} style={{ borderRadius: 8 }} />
        <Flex vertical style={{ minWidth: 0 }}>
          <Typography.Text strong ellipsis style={{ fontSize: 16 }}>
            {bot.username}
          </Typography.Text>
          <Typography.Text type="secondary" ellipsis>
            {doing}
          </Typography.Text>
        </Flex>
      </Flex>
      {name !== 'chat' && !doing.startsWith(name) && (
        <Flex align="center" gap={token.marginXS} style={{ minWidth: 0 }}>
          <ScriptArt name={name} banner={plugin?.banner} size={24} />
          <Typography.Text ellipsis>{name}</Typography.Text>
        </Flex>
      )}
      {activity && activity.tasks.length > 1 && <BotTasks activity={activity} />}
      <Flex gap={token.marginXS}>
        {!focused && (
          <Press tone="primary" size={40} onClick={onOpen} style={{ flex: 1 }}>
            Open
          </Press>
        )}
        <Press size={40} tone="soft" icon={<LuLogOut />} onClick={() => stopBot(bot)} style={{ flex: 1, color: token.colorError }}>
          Leave
        </Press>
      </Flex>
    </Flex>
  );
};

const between = (min: number, max: number) => min + Math.random() * (max - min);

/** Turns the model to `yaw` degrees (0 faces you), seen a little from above. */
export const turnModel = (m: HTMLElement | null, yaw: number) => {
  if (m) m.style.transform = `${TILT} rotateY(${yaw}deg)`;
};
/** Turns the model's head on its own; no angles looks straight ahead. */
export const lookHead = (m: HTMLElement | null, yaw = 0, pitch = 0) => {
  const h = m?.querySelector<HTMLElement>('.jn-head');
  if (h) h.style.transform = yaw || pitch ? `rotateY(${yaw}deg) rotateX(${pitch}deg)` : '';
};

/** Little signs of life: look around, glance at you, shift where it faces. Busy, it mostly watches its work. */
export const useLife = (model: React.RefObject<HTMLDivElement | null>, active: boolean, doing?: Doing) =>
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout>;
    const live = () => {
      const m = model.current;
      if (m && !m.classList.contains('jn-walking')) {
        if (doing && doing !== 'afk') {
          lookHead(m, Math.random() < 0.3 ? -55 : between(-10, 10), between(-4, 18));
        } else {
          lookHead(m, between(-45, 45), between(-14, 12));
          if (!doing && Math.random() < 0.35) turnModel(m, between(-35, 35));
        }
      }
      timer = setTimeout(live, between(2200, 5500));
    };
    timer = setTimeout(live, between(500, 2500));
    return () => clearTimeout(timer);
  }, [active, doing]);

/**
 * One bot in the world, as a small 3D figure in its own skin and armor. Idle,
 * it strolls, turns and looks around, and sits down when nothing happens for a
 * while; busy, it faces its work (a block to mine, a rod to fish with…).
 * It drops in when it arrives, hops when it gets in, flashes red when hurt,
 * goes grey while away, puffs into smoke when kicked or gone and sets off a
 * firework when done. You can pick it up and put it somewhere else. Motion is
 * timers and CSS transitions only, and all of it stops while `moving` is off.
 */
const BotActor: React.FC<{
  bot: Bot;
  /** Ground it may walk on, left to right, and where it starts. */
  path: Spot[];
  home: number;
  /** Walk around and look about; off while the window is in the background or motion is reduced. */
  moving: boolean;
  /** Its page is open and the world is zoomed in on it: it stays put. */
  focused: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** It just turned up: it drops in. */
  arriving?: boolean;
  /** It has gone: it puffs away before it is removed. */
  leaving?: boolean;
  /** Picked up by the pointer, which moves it; it stops walking. */
  held?: boolean;
  /** Counts drops: a new count lets it fall onto its (new) spot. */
  drop?: number;
}> = ({ bot, path, home, moving, focused, open, onOpenChange, arriving, leaving, held, drop = 0 }) => {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const model = useRef<HTMLDivElement>(null);
  const at = useRef(home);
  const online = bot.status === 'connected';
  const info = useActorInfo(bot.botId, online);
  const activity = useBotActivity(bot.botId);
  const doing = useActing(bot, activity, info.held, online);
  const [hurt, flashHurt] = usePulse(400);
  const [kicked, puff] = usePulse(900);
  const [cheering, cheer] = usePulse(1400);
  const [joined, hop] = usePulse(900);
  const last = useRef({ health: info.health, status: bot.status, state: activity?.state });

  useEffect(() => {
    const prev = last.current;
    if (info.health !== undefined && prev.health !== undefined && info.health < prev.health) flashHurt();
    if (prev.status === 'connected' && bot.status !== 'connected') puff();
    if (prev.status !== 'connected' && bot.status === 'connected') hop();
    if (prev.state === 'running' && activity?.state === 'finished') cheer();
    last.current = { health: info.health, status: bot.status, state: activity?.state };
  }, [info.health, bot.status, activity?.state]);

  const turn = (yaw: number) => turnModel(model.current, yaw);
  const look = (yaw = 0, pitch = 0) => lookHead(model.current, yaw, pitch);

  // Stand on the spot: settle there after a drop, step over when the ground changes (new world, resize).
  const dropped = useRef(drop);
  const ground = useRef(path);
  useLayoutEffect(() => {
    at.current = Math.min(Math.max(0, home), path.length - 1);
    const spot = path[at.current];
    if (!spot || !outer.current || !inner.current) return;
    const falling = dropped.current !== drop;
    const moved = ground.current !== path;
    dropped.current = drop;
    ground.current = path;
    const ease = falling ? 'transform 150ms ease-out' : moved ? 'transform 400ms ease-in-out' : 'none';
    outer.current.style.transition = ease;
    inner.current.style.transition = ease;
    outer.current.style.transform = `translateX(${spot.x}px)`;
    inner.current.style.transform = `translateY(${spot.y}px)`;
  }, [path, home, drop]);

  // Face the work, or the camera; sit down when afk.
  useEffect(() => {
    const m = model.current;
    if (!m) return;
    m.classList.toggle('jn-sitting', doing === 'afk');
    m.classList.toggle('jn-fishing', doing === 'fish');
    m.classList.toggle('jn-swinging', !!doing && doing !== 'afk' && doing !== 'fish' && doing !== 'trade');
    m.classList.toggle('jn-fast', doing === 'fight');
    turn(doing && doing !== 'afk' ? 70 : doing === 'afk' ? 15 : 0);
    look();
  }, [doing]);

  useLife(model, moving && online, doing);

  // Stroll: turn, walk to a nearby spot one column at a time, stop a while, repeat.
  useEffect(() => {
    const o = outer.current;
    const i = inner.current;
    const m = model.current;
    if (!moving || focused || held || leaving || doing || !online || path.length < 2 || !o || !i || !m) return;
    let timer: ReturnType<typeof setTimeout>;
    let hop: ReturnType<typeof setTimeout>;
    const stroll = () => {
      const target = Math.max(0, Math.min(path.length - 1, home + Math.round((Math.random() * 2 - 1) * 4)));
      if (target === at.current) {
        timer = setTimeout(stroll, between(2000, 6000));
        return;
      }
      const dir = Math.sign(target - at.current);
      look();
      turn(dir * 80);
      const step = () => {
        if (at.current === target) {
          m.classList.remove('jn-walking');
          turn(between(-25, 25));
          timer = setTimeout(stroll, between(3000, 9000));
          return;
        }
        m.classList.add('jn-walking');
        const from = path[at.current];
        const to = path[(at.current += dir)];
        const ms = (Math.abs(to.x - from.x) / SPEED) * 1000;
        o.style.transition = `transform ${ms}ms linear`;
        o.style.transform = `translateX(${to.x}px)`;
        hop = setTimeout(() => {
          i.style.transition = '';
          i.style.transform = `translateY(${to.y}px)`;
        }, ms / 2);
        timer = setTimeout(step, ms);
      };
      // Turn first, then set off.
      timer = setTimeout(step, 280);
    };
    timer = setTimeout(stroll, between(800, 3800));
    return () => {
      clearTimeout(timer);
      clearTimeout(hop);
      m.classList.remove('jn-walking');
      // Stop where it is now rather than finishing the step.
      o.style.transform = getComputedStyle(o).transform;
      o.style.transition = 'none';
    };
  }, [moving, focused, held, leaving, doing, online, path, home]);

  const state = [
    !online && !leaving && 'jn-away',
    hurt && 'jn-hurt',
    cheering && 'jn-cheer',
    joined && 'jn-joined',
    open && 'jn-open',
    arriving && 'jn-arrive',
    leaving && 'jn-leave',
    held && 'jn-grabbed',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={outer} className="jn-actor">
      <div ref={inner} className="jn-actor-y">
        {online && doing && <Prop doing={doing} />}
        <Popover
          open={open}
          onOpenChange={onOpenChange}
          trigger="click"
          placement="top"
          destroyOnHidden
          content={
            <BotCard
              bot={bot}
              activity={activity}
              focused={focused}
              onOpen={() => {
                onOpenChange(false);
                setSelectedBot(bot);
              }}
            />
          }
        >
          <div className={`jn-bot ${state}`} data-world={`bot:${bot.botId}`} style={{ left: -8 * P, top: -32 * P, width: 16 * P, height: 32 * P }}>
            <span className="jn-shadow" />
            <span className="jn-nameplate">{bot.username}</span>
            {/* Shown when it is petted; see LivingWorld. */}
            <span aria-hidden className="jn-hearts">
              <i />
              <i />
              <i />
            </span>
            <div className="jn-view">
              <BotModel ref={model} username={bot.username} armor={online ? info.armor : undefined} held={online ? info.held : undefined} />
            </div>
            {(kicked || leaving) && <Burst colors={['#d8d8d8', '#a8a8a8']} y={12 * P} />}
            {arriving && <Burst colors={['#e8e0d0', '#c8bca8']} y={30 * P} dust />}
            {joined && <Burst colors={['#ffffff', '#ffe27a', '#9be8ff']} y={4 * P} />}
            {cheering && <Burst colors={['#ff5a5a', '#ffd84a', '#5ad8ff', '#8aff6a']} y={-10 * P} />}
          </div>
        </Popover>
      </div>
    </div>
  );
};

export default BotActor;
