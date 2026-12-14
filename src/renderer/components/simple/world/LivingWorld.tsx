import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import VersionScene from '../../mcLauncher/VersionScene';
import { H, W, drawScene, seeded, type Walk, type Weather } from '../../mcLauncher/scenes';
import useWindowActive from '../../../hooks/useWindowActive';
import { useSettingsStore, selectActiveBots, selectSelectedBot, setSelectedBot } from '../../../redux/settings';
import type { ActiveBotsType } from '../../../../main/src/types';
import BotActor, { type Spot } from './BotActor';
import PlayerActor from './PlayerActor';
import useWorld from './useWorld';
import Visitors from './Visitors';
import { carriesAction, runDroppedAction } from '../dropAction';
import './world.css';

/** At most this many bots walk around; the rest stay in the bot rail. */
const MAX_ACTORS = 8;

type Frame = { s: number; ox: number; oy: number; x0: number; x1: number };

/** How the 1400×880 world sits in the window (bottom-anchored, cropped), and the free middle band bots keep to. */
const useFrame = (ref: React.RefObject<HTMLDivElement | null>) => {
  const [frame, setFrame] = useState<Frame>();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const s = Math.max(el.clientWidth / W, el.clientHeight / H);
      const ox = (el.clientWidth - W * s) / 2;
      const left = -ox / s;
      const width = el.clientWidth / s;
      // Bands snap to whole columns, so small resizes keep the bots where they are.
      const x0 = Math.round((left + width * 0.32) / 32) * 32;
      const x1 = Math.round((left + width * 0.78) / 32) * 32;
      setFrame((f) =>
        f && f.x0 === x0 && f.x1 === x1 && Math.abs(f.s - s) < 1e-3 && Math.abs(f.ox - ox) < 0.5
          ? f
          : { s, ox, oy: el.clientHeight - H * s, x0, x1 },
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return frame;
};

/** Ground runs bots can walk without a jump of more than three blocks. */
const runsOf = (walk: Walk, x0: number, x1: number) => {
  const all = walk.h.map((y, i) => ({ x: i * walk.step + walk.step / 2, y })).filter((s) => s.y < H);
  const band = all.filter((s) => s.x >= x0 && s.x <= x1);
  const runs: Spot[][] = [];
  for (const spot of band.length ? band : all) {
    const run = runs[runs.length - 1];
    const prev = run?.[run.length - 1];
    if (prev && spot.x - prev.x === walk.step && Math.abs(spot.y - prev.y) <= 48) run.push(spot);
    else runs.push([spot]);
  }
  return runs;
};

/** The ground nearest `want`: the run under it, and the spot on that run. */
const placeAt = (runs: Spot[][], want: number) => {
  let best = { path: runs[0], home: 0, d: Infinity };
  for (const path of runs)
    path.forEach((spot, home) => {
      const d = Math.abs(spot.x - want);
      if (d < best.d) best = { path, home, d };
    });
  return { path: best.path, home: best.home };
};

type Bot = ActiveBotsType[number];
/** Where a bot stands, as a share of the band, and how often it was dropped there. */
type Slot = { at: number; drop: number };

/** The middle of the widest gap between the bots already standing (with room at the edges). */
const widestGap = (taken: number[]) => {
  const edges = [-0.1, ...taken.sort((a, b) => a - b), 1.1];
  let best = 0.5;
  let size = -1;
  for (let i = 1; i < edges.length; i++)
    if (edges[i] - edges[i - 1] > size) {
      size = edges[i] - edges[i - 1];
      best = (edges[i] + edges[i - 1]) / 2;
    }
  return Math.min(0.95, Math.max(0.05, best));
};

/**
 * Where each bot stands. A newcomer takes the widest gap and everyone else
 * stays where they are; a bot only moves when you drop it somewhere else.
 * A bot that drops out of the list for a moment gets its own spot back.
 */
const useSlots = (ids: number[]) => {
  const slots = useRef(new Map<number, Slot>()).current;
  const [, bump] = useState(0);
  for (const id of ids) if (!slots.has(id)) slots.set(id, { at: widestGap(ids.flatMap((i) => slots.get(i)?.at ?? [])), drop: 0 });
  for (const id of slots.keys()) if (slots.size > 48 && !ids.includes(id)) slots.delete(id);
  const move = useRef((id: number, at: number) => {
    const slot = slots.get(id);
    if (!slot) return;
    slots.set(id, { at, drop: slot.drop + 1 });
    bump((n) => n + 1);
  }).current;
  return [slots, move] as const;
};

/** Bots that just left stay a moment longer, to puff away. */
const useLeaving = (bots: Bot[], ms: number) => {
  const [gone, setGone] = useState<Bot[]>([]);
  const prev = useRef(bots);
  useEffect(() => {
    const ids = new Set(bots.map((b) => b.botId));
    const left = prev.current.filter((b) => !ids.has(b.botId));
    prev.current = bots;
    if (!left.length) return;
    setGone((g) => [...g.filter((b) => !ids.has(b.botId)), ...left]);
    setTimeout(() => setGone((g) => g.filter((b) => !left.includes(b))), ms);
  }, [bots, ms]);
  return gone.filter((b) => !bots.some((x) => x.botId === b.botId));
};

/** Bots that turned up while the world was already there; the first ones are simply standing. */
const useArriving = (bots: Bot[], ms: number) => {
  const seen = useRef<Set<number>>();
  const [arriving, setArriving] = useState<number[]>([]);
  useEffect(() => {
    const ids = bots.map((b) => b.botId);
    if (!seen.current) {
      seen.current = new Set(ids);
      return;
    }
    const known = seen.current;
    const fresh = ids.filter((id) => !known.has(id));
    for (const id of ids) known.add(id);
    if (!fresh.length) return;
    setArriving((a) => [...a, ...fresh]);
    setTimeout(() => setArriving((a) => a.filter((id) => !fresh.includes(id))), ms);
  }, [bots, ms]);
  return arriving;
};

/** Snowflakes, each its own size, speed and sway; made once, so the snowfall never restarts. */
const FLAKES = (() => {
  const rand = seeded('snow');
  return Array.from({ length: 44 }, () => {
    const near = rand();
    return {
      left: `${(rand() * 104 - 2).toFixed(2)}%`,
      size: near > 0.85 ? 4 : near > 0.4 ? 3 : 2,
      opacity: 0.35 + near * 0.45,
      fall: `${(26 - near * 12).toFixed(1)}s`,
      delay: `${(-rand() * 26).toFixed(1)}s`,
      sway: `${Math.round(8 + rand() * 22)}px`,
      swayTime: `${(3 + rand() * 4).toFixed(1)}s`,
    };
  });
})();

const Weather: React.FC<{ weather: Weather }> = ({ weather }) => (
  <>
    {/* Always there, so the snowfall carries on when it stops and starts again. */}
    <div aria-hidden className={`jn-weather jn-snowfall${weather === 'snow' ? '' : ' jn-off'}`}>
      {FLAKES.map((f, i) => (
        <i key={i} style={{ left: f.left, animationDuration: f.fall, animationDelay: f.delay }}>
          <b style={{ width: f.size, height: f.size, opacity: f.opacity, '--sway': f.sway, animationDuration: f.swayTime } as React.CSSProperties} />
        </i>
      ))}
    </div>
    {(weather === 'rain' || weather === 'thunder') && (
      <div aria-hidden className="jn-weather jn-rain">
        {weather === 'thunder' && <div className="jn-flash" />}
      </div>
    )}
  </>
);

/** Gravity, world units per second squared; a bot is 64 units tall. */
const GRAVITY = 2600;

/** A bot picked up by the pointer: where it is, how fast it goes, and how far it swings. */
type Carried = ReturnType<typeof carried> & { sx: number; sy: number; dx: number; dy: number };
const carried = (id: number, actor: HTMLElement, lift: HTMLElement, view: HTMLElement, x: number, y: number) => ({
  id,
  actor,
  lift,
  view,
  x,
  y,
  vx: 0,
  vy: 0,
  /** Swing in degrees around the hand, and its speed. */
  tilt: 0,
  spin: 0,
  on: false,
  falling: false,
  to: undefined as { x: number; y: number; at: number } | undefined,
  onLand: undefined as (() => void) | undefined,
});

/**
 * Moves a carried bot every frame until it lands. Held, it follows the pointer
 * and swings from the hand like a pendulum, leaning back against the motion.
 * Let go, it keeps that speed, falls, bounces off the band's ends and the
 * ground until it settles, then gets its new spot with a squash.
 */
const simulate = (
  d: Carried,
  place: React.MutableRefObject<{ frame?: Frame; runs?: Spot[][]; moveSlot: (id: number, at: number) => void }>,
) => {
  d.actor.style.transition = 'none';
  d.lift.style.transition = 'none';
  d.view.classList.add('jn-fly');
  let last = performance.now();
  const step = (now: number) => {
    const dt = Math.min(0.033, (now - last) / 1000);
    last = now;
    const { frame: f, runs, moveSlot } = place.current;
    if (!f || !runs || !d.actor.isConnected) return;
    let target = 0;
    if (!d.falling) {
      // Follow the pointer; speed is smoothed from its moves, and fades once it rests.
      const to = d.to ?? d;
      const k = dt > 0 ? 1 / dt : 0;
      const resting = d.to && now - d.to.at > 80;
      d.vx = d.vx * 0.7 + (resting ? 0 : (to.x - d.x) * k * 0.3);
      d.vy = d.vy * 0.7 + (resting ? 0 : (to.y - d.y) * k * 0.3);
      d.x = to.x;
      d.y = to.y;
      target = Math.max(-50, Math.min(50, d.vx * 0.045));
    } else {
      d.vy += GRAVITY * dt;
      d.vx *= 1 - 0.25 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.x < f.x0 || d.x > f.x1) {
        d.x = Math.max(f.x0, Math.min(f.x1, d.x));
        d.vx = -d.vx * 0.45;
      }
      const ground = placeAt(runs, d.x);
      const gy = ground.path[ground.home].y;
      if (d.y >= gy && d.vy >= 0) {
        d.y = gy;
        squash(d.actor, Math.min(1, d.vy / 1400));
        if (d.vy > 520) {
          d.vy = -d.vy * 0.3;
          d.vx *= 0.55;
          d.spin -= d.vx * 0.05;
        } else {
          d.view.classList.remove('jn-fly');
          d.view.style.transform = '';
          moveSlot(d.id, Math.min(1, Math.max(0, (d.x - f.x0) / (f.x1 - f.x0))));
          d.onLand?.();
          return;
        }
      }
    }
    // A damped spring: swings past and settles, like something hanging.
    d.spin += ((target - d.tilt) * 140 - d.spin * 7) * dt;
    d.tilt += d.spin * dt;
    d.actor.style.transform = `translateX(${d.x}px)`;
    d.lift.style.transform = `translateY(${d.y}px)`;
    d.view.style.transform = `rotateZ(${d.tilt}deg)`;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
};

/** A short squash on landing, harder the faster it came down. */
const squash = (actor: HTMLElement, force: number) => {
  const bot = actor.querySelector<HTMLElement>('.jn-bot');
  if (!bot || force < 0.1) return;
  bot.style.setProperty('--squash', String(force));
  bot.classList.remove('jn-land');
  void bot.offsetWidth;
  bot.classList.add('jn-land');
};

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** How close to get: the target's height as a share of the window, where its feet land, and the most to zoom. */
type View = { size: number; x: number; y: number; max: number };
/** A bot's page: the bot a little right of centre, clear of the page's text and buttons. */
const BOT_VIEW: View = { size: 0.3, x: 0.62, y: 0.8, max: 3 };
/** The Play tab: you, right of the launch controls. */
const PLAYER_VIEW: View = { size: 0.3, x: 0.68, y: 0.8, max: 3 };
/** While the game starts: up close, still clear of the launch controls. */
const LAUNCH_VIEW: View = { size: 0.5, x: 0.68, y: 0.84, max: 4.5 };

/**
 * Zooms the world in on one of its figures, and out again when there is none:
 * one transform on a wrapper, eased by a CSS transition.
 */
const useFocus = (
  root: React.RefObject<HTMLDivElement | null>,
  zoom: React.RefObject<HTMLDivElement | null>,
  target: string | undefined,
  view: View,
  deps: unknown[],
) =>
  useLayoutEffect(() => {
    const el = zoom.current;
    const host = root.current;
    if (!el || !host) return;
    const figure = target ? el.querySelector(`[data-world="${target}"]`) : null;
    if (!figure) {
      el.style.transform = '';
      return;
    }
    // Measure where it would be unzoomed, even halfway through a zoom.
    const now = new DOMMatrix(getComputedStyle(el).transform);
    const box = host.getBoundingClientRect();
    const r = figure.getBoundingClientRect();
    const x = (r.left + r.width / 2 - box.left - now.e) / now.a;
    const y = (r.bottom - box.top - now.f) / now.a;
    const z = clamp((box.height * view.size) / (r.height / now.a), 1.6, view.max);
    const tx = clamp(box.width * view.x - z * x, box.width * (1 - z), 0);
    const ty = clamp(box.height * view.y - z * y, box.height * (1 - z), 0);
    el.style.transform = `translate(${tx}px, ${ty}px) scale(${z})`;
  }, [target, view, ...deps]);

/** Pointer turns over the same bot, close together, that count as petting it. */
const PET_TURNS = 4;
const PET_GAP_MS = 600;

const replays = new WeakMap<Element, ReturnType<typeof setTimeout>>();
/** Plays a one-shot class on a world element again, even while it still runs, and takes it off once done. */
const replay = (el: Element, name: string) => {
  el.classList.remove(name);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(name);
  clearTimeout(replays.get(el));
  replays.set(el, setTimeout(() => el.classList.remove(name), 1800));
};

const CONTROLS = 'button, a, input, textarea, select, label, img, svg, canvas, video, [role], [tabindex], [contenteditable]';
const isClear = (color: string) => color === 'transparent' || /^rgba\(.*,\s*0\)$/.test(color);

/** Whether this text sits right under the point; the empty rest of a text's box lets the world through. */
const textAt = (el: Element, x: number, y: number) => {
  for (const node of el.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
  }
  return false;
};

/** Whether the page shows something of its own here: a control, a fill, a frame or text. Bare layout boxes don't count. */
const shows = (el: Element, x: number, y: number) => {
  if (el.matches(CONTROLS)) return true;
  const s = getComputedStyle(el);
  return (
    !isClear(s.backgroundColor) ||
    s.backgroundImage !== 'none' ||
    s.boxShadow !== 'none' ||
    (s.borderStyle !== 'none' && parseFloat(s.borderWidth) > 0 && !isClear(s.borderColor)) ||
    textAt(el, x, y)
  );
};

/**
 * What of the world is under the pointer: the figure there, `null` on bare
 * world, or `undefined` when the page shows something there. The page's
 * layout boxes let the world through, so no page has to mark them.
 */
const worldAt = (e: MouseEvent, world: Element): Element | null | undefined => {
  let reached = false;
  for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
    if (world.contains(el)) {
      reached = true;
      const hit = el.closest('[data-world]');
      if (hit) return hit;
    } else if (reached) return null;
    else if (shows(el, e.clientX, e.clientY)) return undefined;
  }
  return reached ? null : undefined;
};

/**
 * Simple mode's background: a living pixel world with a clock, weather and
 * seasons, where every bot you run walks around in its own skin. Clicking a
 * bot (through the empty parts of the page) shows who it is and what it does.
 * All motion stops while the window is in the background.
 */
const LivingWorld: React.FC<{
  version: string;
  clear: boolean;
  animated: boolean;
  bots: boolean;
  /** The Play tab's alt, standing in the world instead of the bots. */
  player?: { username: string; launching: boolean; onPick: (username: string) => void };
}> = ({ version, clear, animated, bots: showBots, player }) => {
  const root = useRef<HTMLDivElement>(null);
  const zoom = useRef<HTMLDivElement>(null);
  const bots = useSettingsStore(selectActiveBots);
  const selectedId = useSettingsStore(selectSelectedBot)?.botId;
  const { scene, seed, sky, skipTime } = useWorld(version, bots);
  const active = useWindowActive();
  const frame = useFrame(root);
  const [openBot, setOpenBot] = useState<number>();
  const [picking, setPicking] = useState(false);
  const [held, setHeld] = useState<number>();
  const { walk } = drawScene(scene, seed, animated);
  const top = useMemo(() => bots.slice(0, MAX_ACTORS), [bots]);
  const leaving = useLeaving(top, 750);
  const arriving = useArriving(bots, 1200);
  const actors = showBots ? top : [];
  const shown = showBots ? [...top, ...leaving] : [];
  const [slots, moveSlot] = useSlots(shown.map((b) => b.botId));

  const runs = useMemo(() => (frame && walk ? runsOf(walk, frame.x0, frame.x1) : undefined), [frame, walk]);
  const placeOf = (botId: number) => {
    const slot = slots.get(botId);
    return runs && frame && slot ? { ...placeAt(runs, frame.x0 + slot.at * (frame.x1 - frame.x0)), drop: slot.drop } : undefined;
  };
  // You stand a little right of the middle of the band.
  const hasPlayer = !!player;
  const playerSpot = useMemo(() => (runs && frame && hasPlayer ? placeAt(runs, (frame.x0 + 3 * frame.x1) / 4) : undefined), [runs, frame, hasPlayer]);
  // The animals keep to the longest stretch of open ground.
  const ground = useMemo(() => (walk ? runsOf(walk, 0, W).reduce<Spot[]>((a, r) => (r.length > a.length ? r : a), []) : undefined), [walk]);
  const focus = showBots ? actors.find((b) => b.botId === selectedId)?.botId : undefined;
  const launching = !!player?.launching;
  useFocus(
    root,
    zoom,
    player ? 'player' : focus === undefined ? undefined : `bot:${focus}`,
    player ? (launching ? LAUNCH_VIEW : PLAYER_VIEW) : BOT_VIEW,
    [runs, slots.get(focus ?? -1)?.drop, playerSpot, player?.username],
  );

  // The page sits on top of the world; clicks on its empty parts reach the bots and the sun.
  const skip = useRef(skipTime);
  skip.current = skipTime;
  const place = useRef({ frame, runs, moveSlot });
  place.current = { frame, runs, moveSlot };
  const botsNow = useRef(bots);
  botsNow.current = bots;
  const focused = useRef(focus);
  focused.current = focus;
  useEffect(() => {
    const world = root.current;
    const host = world?.parentElement;
    if (!world || !host) return;
    const at = (e: MouseEvent) => worldAt(e, world);
    let hovered: Element | undefined;
    let pending = 0;
    let drag: Carried | undefined;
    let dragged = false;
    /** Rubbing back and forth over a bot pets it, like feeding an animal: it hops and hearts float up. */
    let pet = { bot: undefined as Element | undefined, x: 0, dir: 0, turns: 0, at: 0 };
    const petting = (hit: Element | undefined, x: number) => {
      if (!hit?.getAttribute('data-world')?.startsWith('bot:')) return;
      if (pet.bot !== hit) pet = { bot: hit, x, dir: 0, turns: 0, at: 0 };
      if (Math.abs(x - pet.x) < 8) return;
      const dir = Math.sign(x - pet.x);
      const now = performance.now();
      if (pet.dir && dir !== pet.dir) pet.turns = now - pet.at < PET_GAP_MS ? pet.turns + 1 : 1;
      if (pet.dir !== dir) pet.at = now;
      pet.dir = dir;
      pet.x = x;
      if (pet.turns < PET_TURNS) return;
      pet.turns = 0;
      replay(hit, 'jn-loved');
    };
    const live = (hit: Element | null | undefined) => (!hit || (hit.getAttribute('data-world') === 'sun' && !skip.current) ? undefined : hit);
    const hover = (hit: Element | undefined) => {
      if (hit === hovered) return;
      hovered?.classList.remove('jn-hover');
      hit?.classList.add('jn-hover');
      hovered = hit;
    };
    /** The online bot under a dragged action, if any. */
    const botAt = (e: DragEvent) => {
      const hit = at(e);
      const id = Number(hit?.getAttribute('data-world')?.match(/^bot:(\d+)$/)?.[1]);
      const bot = botsNow.current.find((b) => b.botId === id);
      return bot && carriesAction(e, bot) ? { hit: hit!, bot } : undefined;
    };
    const dragOver = (e: DragEvent) => {
      if (!carriesAction(e)) return;
      const target = botAt(e);
      hover(target?.hit);
      if (!target) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
    };
    const dragEnd = () => hover(undefined);
    // Scrolling up over a bot zooms in on it; scrolling down over the world zooms back out to every bot.
    const wheel = (e: WheelEvent) => {
      const over = Math.abs(e.deltaY) < 20 ? undefined : at(e);
      if (over === undefined) return;
      if (e.deltaY > 0) {
        if (focused.current !== undefined) setSelectedBot(null);
        return;
      }
      const id = Number(over?.getAttribute('data-world')?.match(/^bot:(\d+)$/)?.[1]);
      const bot = botsNow.current.find((b) => b.botId === id);
      if (bot && bot.botId !== focused.current) setSelectedBot(bot);
    };
    const dropOn = (e: DragEvent) => {
      const target = botAt(e);
      hover(undefined);
      if (!target || !runDroppedAction(e, target.bot)) return;
      e.preventDefault();
      // A happy hop says it got the job.
      replay(target.hit, 'jn-loved');
    };
    /** The pointer in the world's own units. */
    const toWorld = (e: MouseEvent) => {
      const f = place.current.frame;
      const z = zoom.current && new DOMMatrix(getComputedStyle(zoom.current).transform);
      const box = root.current?.getBoundingClientRect();
      if (!f || !z || !box) return undefined;
      return { x: ((e.clientX - box.left - z.e) / z.a - f.ox) / f.s, y: ((e.clientY - box.top - z.f) / z.a - f.oy) / f.s };
    };
    const down = (e: PointerEvent) => {
      dragged = false;
      const what = live(at(e));
      const id = what?.getAttribute('data-world')?.match(/^bot:(\d+)$/)?.[1];
      const actor = what?.closest<HTMLElement>('.jn-actor');
      const lift = actor?.querySelector<HTMLElement>('.jn-actor-y');
      const view = actor?.querySelector<HTMLElement>('.jn-view');
      const p = toWorld(e);
      if (e.button !== 0 || !id || !actor || !lift || !view || view.classList.contains('jn-fly') || !p) return;
      const x = new DOMMatrix(getComputedStyle(actor).transform).e;
      const y = new DOMMatrix(getComputedStyle(lift).transform).f;
      drag = { ...carried(Number(id), actor, lift, view, x, y), sx: e.clientX, sy: e.clientY, dx: x - p.x, dy: y - p.y };
    };
    const carry = (e: PointerEvent) => {
      if (!drag) return false;
      if (!drag.on) {
        if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return true;
        drag.on = true;
        host.setPointerCapture(e.pointerId);
        host.style.cursor = 'grabbing';
        // Carrying a bot across the page must not select its text.
        host.style.userSelect = 'none';
        window.getSelection()?.removeAllRanges();
        setOpenBot(undefined);
        setHeld(drag.id);
        simulate(drag, place);
      }
      const p = toWorld(e);
      // Held a little above where it was grabbed, so it reads as picked up.
      if (p) drag.to = { x: p.x + drag.dx, y: p.y + drag.dy - 10, at: performance.now() };
      return true;
    };
    const up = () => {
      const d = drag;
      drag = undefined;
      if (!d?.on) return;
      dragged = true;
      host.style.cursor = '';
      host.style.userSelect = '';
      // Let go: it keeps the speed it was moving at and falls.
      d.falling = true;
      d.onLand = () => setHeld(undefined);
    };
    const move = (e: PointerEvent) => {
      if (carry(e) || pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        const hit = live(at(e));
        petting(hit, e.clientX);
        if (hit === hovered) return;
        hover(hit);
        host.style.cursor = hit ? 'pointer' : '';
      });
    };
    const click = (e: MouseEvent) => {
      // A drop is not a click.
      if (dragged) {
        dragged = false;
        e.stopPropagation();
        return;
      }
      const hit = live(at(e));
      const what = hit?.getAttribute('data-world');
      if (what === 'sun') skip.current?.();
      else if (what === 'player') setPicking(true);
      else if (what === 'visitor') {
        if (hit) replay(hit, 'jn-poked');
      } else if (what?.startsWith('bot:')) setOpenBot(Number(what.slice(4)));
    };
    host.addEventListener('pointerdown', down);
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerup', up);
    host.addEventListener('pointercancel', up);
    host.addEventListener('click', click, true);
    host.addEventListener('dragover', dragOver);
    host.addEventListener('dragleave', dragEnd);
    host.addEventListener('drop', dropOn);
    host.addEventListener('wheel', wheel, { passive: true });
    return () => {
      cancelAnimationFrame(pending);
      host.removeEventListener('pointerdown', down);
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerup', up);
      host.removeEventListener('pointercancel', up);
      host.removeEventListener('click', click, true);
      host.removeEventListener('dragover', dragOver);
      host.removeEventListener('dragleave', dragEnd);
      host.removeEventListener('drop', dropOn);
      host.removeEventListener('wheel', wheel);
      hovered?.classList.remove('jn-hover');
      host.style.cursor = '';
    };
  }, []);

  const night = sky.time > 13000 && sky.time < 23000;
  const outside = scene.realm === 'overworld' && sky.weather === 'clear';

  return (
    <div ref={root} className={animated && active ? undefined : 'jn-paused'} style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
      <div ref={zoom} className="jn-zoom" style={animated ? undefined : { transition: 'none' }}>
      <VersionScene version={version} scene={scene} seed={seed} animated={animated} fade={clear} sky={sky} />
      {frame && (
        <div className="jn-layer" style={{ transform: `translate(${frame.ox}px, ${frame.oy}px) scale(${frame.s})` }}>
          {shown.map((bot) => {
            const at = placeOf(bot.botId);
            const gone = leaving.includes(bot);
            return at ? (
              <BotActor
                key={bot.botId}
                bot={bot}
                path={at.path}
                home={at.home}
                drop={at.drop}
                moving={animated && active}
                focused={bot.botId === focus}
                open={!gone && openBot === bot.botId}
                onOpenChange={(open) => setOpenBot(open ? bot.botId : undefined)}
                arriving={arriving.includes(bot.botId)}
                leaving={gone}
                held={held === bot.botId}
              />
            ) : null;
          })}
          {player && playerSpot && (
            <PlayerActor
              username={player.username}
              spot={playerSpot.path[playerSpot.home]}
              moving={animated && active}
              launching={launching}
              open={picking}
              onOpenChange={setPicking}
              onPick={player.onPick}
            />
          )}
          {animated && (
            <Visitors time={outside && scene.sun ? (night ? 'night' : 'day') : undefined} ground={scene.realm === 'overworld' && !night ? ground : undefined} active={active} />
          )}
        </div>
      )}
      </div>
      {animated && <Weather weather={sky.weather} />}
    </div>
  );
};

export default LivingWorld;
