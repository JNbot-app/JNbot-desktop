import { useEffect, useRef, useState } from 'react';
import type { ActiveBotsType } from '../../../../main/src/types';
import type { InfoData } from '../../bot/types';
import botEvents from '../../../utils/botEvents';
import useNow from '../../../hooks/useNow';
import { useSettingsStore, selectSelectedBot } from '../../../redux/settings';
import { SCENES, localTime, sceneById, sceneFor, sceneOfDay, seasonOf, seeded, type Realm, type Sky, type Weather } from '../../mcLauncher/scenes';

type BotWorld = NonNullable<InfoData['world']> & { at: number };

/** Time of day of a bot's world, run forward from when it was last heard. */
const worldTime = (w: BotWorld, now: number) => Math.round((w.time + (w.cycle ? (now - w.at) / 50 : 0)) % 24000);

/** Changes in the sky must hold this long before the world follows, so bots joining, leaving or switching servers don't flicker it. */
const SETTLE_MS = 10_000;

const sameWorld = (a: BotWorld, b: InfoData['world'] & {}, now: number) =>
  a.raining === b.raining && a.thunder === b.thunder && a.dimension === b.dimension && Math.abs(worldTime(a, now) - b.time) < 600;

/**
 * The world (time, weather, dimension) of one online bot. It keeps the last
 * world while the source changes or goes away, and only takes a different one
 * once it has held for a while; only real changes re-render.
 */
const useBotWorld = (botId: number | undefined) => {
  const [world, setWorld] = useState<BotWorld>();
  const shown = useRef<BotWorld>();
  const pending = useRef<BotWorld>();
  useEffect(() => {
    pending.current = undefined;
    if (botId === undefined) return;
    const show = (w: BotWorld) => {
      shown.current = w;
      pending.current = undefined;
      setWorld(w);
    };
    const unsub = botEvents.subscribe(
      botId,
      'info',
      (info: InfoData) => {
        const next = info.world;
        if (!next) return;
        const now = Date.now();
        const prev = shown.current;
        const wait = pending.current;
        if (!prev) show({ ...next, at: now });
        else if (sameWorld(prev, next, now)) pending.current = undefined;
        else if (!wait || !sameWorld(wait, next, now)) pending.current = { ...next, at: now };
        else if (now - wait.at >= SETTLE_MS) show({ ...next, at: now });
      },
      { throttle: 2000, ignorePrevious: true },
    );
    botEvents.action(botId, 'infoPacket');
    return unsub;
  }, [botId]);
  return world;
};

/** The bot whose world is shown: the selected one, else whichever was shown before, while it stays online. */
const useSource = (bots: ActiveBotsType, selectedId: number | undefined) => {
  const last = useRef<number>();
  const online = bots.filter((b) => b.status === 'connected');
  const source = online.find((b) => b.botId === selectedId) ?? online.find((b) => b.botId === last.current) ?? online[0];
  if (source) last.current = source.botId;
  return source?.botId;
};

const realmOf = (dimension: string | undefined): Realm | undefined =>
  dimension?.includes('nether') ? 'nether' : dimension?.includes('end') ? 'end' : undefined;

/** Weather when no bot reports any: a few hours of each, the same for everyone that day. */
const localWeather = (day: string, hour: number): Weather => {
  const r = seeded(`${day}|${Math.floor(hour / 4)}`)();
  return r < 0.62 ? 'clear' : r < 0.88 ? 'rain' : 'thunder';
};

/**
 * Simple mode's world: the chosen scene with a layout that changes daily, the
 * clock and the weather (from the active bot's server when one is online, else
 * the local clock), and the season. A bot in the Nether or the End takes the
 * world there with it.
 */
const useWorld = (version: string, bots: ActiveBotsType) => {
  const choice = useSettingsStore((s) => s.appSettings?.simpleWorld) ?? 'version';
  const selectedId = useSettingsStore(selectSelectedBot)?.botId;
  const now = useNow(20_000);
  const [skip, setSkip] = useState(0);

  const source = useSource(bots, selectedId);
  const world = useBotWorld(source);

  const date = new Date(now);
  const day = date.toDateString();
  const base = choice === 'daily' ? sceneOfDay(day) : (sceneById(choice) ?? sceneFor(version));
  const away = realmOf(world?.dimension);
  const scene = away && base.realm !== away ? sceneOfDay(day, SCENES.filter((s) => s.realm === away)) : base;

  const season = seasonOf(date);
  let weather: Weather = world ? (world.thunder && world.raining ? 'thunder' : world.raining ? 'rain' : 'clear') : localWeather(day, date.getHours());
  if (scene.climate === 'dry') weather = 'clear';
  else if (weather !== 'clear' && (scene.climate === 'cold' || season === 'winter')) weather = 'snow';

  // The last bot's world stays after it leaves, until the next one reports its own.
  const mirrored = !!world && !away;
  const sky: Sky = {
    time: mirrored ? (worldTime(world, now) + (source === undefined ? skip : 0)) % 24000 : (localTime(date) + skip) % 24000,
    weather: scene.realm === 'overworld' ? weather : 'clear',
    season,
  };

  return {
    scene,
    seed: `${scene.id}|${day}`,
    sky,
    /** Clicking the sun or moon jumps half a day, unless a bot's server sets the time. */
    skipTime: (mirrored && source !== undefined) || !scene.sun ? undefined : () => setSkip((s) => s + 12000),
  };
};

export default useWorld;
