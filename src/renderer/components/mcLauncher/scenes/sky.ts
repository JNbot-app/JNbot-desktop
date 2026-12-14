import { W, mix, type SceneDef, type Season } from './kit';

export type Weather = 'clear' | 'rain' | 'thunder' | 'snow';

/** A living sky: Minecraft time of day (0 = sunrise, 6000 = noon, 18000 = midnight), weather and season. */
export type Sky = { time: number; weather: Weather; season: Season };

const NIGHT: [string, string] = ['#03050c', '#121a30'];
const DUSK = '#f08a50';
const STORM = '#4a505a';

/** Day 1, night 0, half-lit at sunrise and sunset. */
const daylight = (sin: number) => Math.max(0, Math.min(1, 0.5 + sin * 1.6));

/** How the scene looks under `sky`: sky colours, light on the land, and where the sun and moon are. */
export const lightScene = (scene: SceneDef, sky: Sky | undefined) => {
  const outside = !!sky && scene.realm === 'overworld';
  const clock = outside && !!scene.sun;
  const angle = clock ? (sky.time / 24000) * Math.PI * 2 : Math.PI / 2;
  const sin = Math.sin(angle);
  const light = clock ? daylight(sin) : 1;
  const glow = clock ? Math.max(0, 1 - Math.abs(sin) * 3.5) : 0;
  const storm = outside ? { clear: 0, snow: 0.25, rain: 0.35, thunder: 0.55 }[sky.weather] : 0;

  const tone = (day: string, night: string, i: number) =>
    mix(mix(mix(day, night, 1 - light), DUSK, i ? glow * 0.6 : glow * 0.15), STORM, storm);
  const brightness = (0.38 + 0.62 * light) * (1 - storm * 0.35);

  const orbit = (a: number) => ({ x: W / 2 - Math.cos(a) * 600, y: 640 - Math.sin(a) * 460 });
  return {
    sky: [tone(scene.sky[0], NIGHT[0], 0), tone(scene.sky[1], NIGHT[1], 1)] as const,
    /** CSS filter for the land, or undefined at full daylight. */
    filter: brightness < 0.995 ? `brightness(${brightness.toFixed(3)}) saturate(${(0.65 + 0.35 * light).toFixed(3)})` : undefined,
    stars: clock ? 1 - light : 0,
    sun: scene.sun && (clock ? { ...orbit(angle), shown: storm < 0.5 } : { x: scene.sun.x + scene.sun.size / 2, y: scene.sun.y + scene.sun.size / 2, shown: true }),
    moon: clock ? { ...orbit(angle + Math.PI), shown: storm < 0.5 } : undefined,
    night: clock && light < 0.3,
  };
};

/** Minecraft time for the local clock: 06:00 is sunrise. */
export const localTime = (date: Date) =>
  Math.round((((date.getHours() + date.getMinutes() / 60 - 6 + 24) % 24) * 1000) % 24000);

export const seasonOf = (date: Date): Season =>
  (['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'] as const)[date.getMonth()];

