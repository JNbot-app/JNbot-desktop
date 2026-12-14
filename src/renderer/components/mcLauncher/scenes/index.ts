import type React from 'react';
import { seeded, type SceneDef, type Walk } from './kit';
import { badlands, cherryGrove, classicOverworld, copperAge, desert, fireflyMeadow, frozenPeaks, jungle, mushroomFields, paleGarden, savannaVillage, skyIslands, swamp } from './overworld';
import { deepDark, lushCaves, ocean, trialChambers } from './below';
import { basaltDeltas, nether, soulSandValley } from './nether';
import { endCity, theEnd } from './end';
import { aurora, candyLand, cloudKingdom, lanternLake, moonBase, retroSunset } from './dream';
import './scenes.css';

export { H, W, mix, seeded, type Realm, type SceneDef, type Season, type Walk } from './kit';
export { Clouds, SeasonContext } from './kit';
export { lightScene, localTime, seasonOf, type Sky, type Weather } from './sky';

/** Every world, in the order the picker shows them. */
export const SCENES: SceneDef[] = [
  classicOverworld, skyIslands, cherryGrove, savannaVillage, desert, badlands, jungle, swamp, mushroomFields,
  frozenPeaks, copperAge, fireflyMeadow, paleGarden, lushCaves, deepDark, trialChambers, ocean,
  nether, soulSandValley, basaltDeltas, theEnd, endCity,
  cloudKingdom, candyLand, aurora, lanternLake, moonBase, retroSunset,
];

export const sceneById = (id: string | undefined) => SCENES.find((s) => s.id === id);

/** The day's world from `list`, the same all day. */
export const sceneOfDay = (day: string, list = SCENES) => list[Math.floor(seeded(day)() * list.length)];

/** The world for a Minecraft version. */
export const sceneFor = (version: string): SceneDef => {
  const [, minorText, patchText] = /^1\.(\d+)(?:\.(\d+))?/.exec(version) ?? [];
  const minor = Number(minorText);
  const patch = Number(patchText ?? 0);
  if (!minor) return skyIslands; // 26.x, snapshots and anything newer
  if (minor >= 21) {
    if (patch >= 9) return copperAge;
    if (patch >= 6) return skyIslands;
    if (patch === 5) return fireflyMeadow;
    if (patch === 4) return paleGarden;
    return trialChambers;
  }
  if (minor === 20) return cherryGrove;
  if (minor === 19) return deepDark;
  if (minor === 18) return frozenPeaks;
  if (minor === 17) return lushCaves;
  if (minor === 16) return nether;
  if (minor >= 14) return savannaVillage;
  if (minor === 13) return ocean;
  if (minor >= 9) return theEnd;
  return classicOverworld;
};

export type Drawn = { art: React.ReactNode; walk?: Walk };

const cache = new Map<string, Drawn>();

/** Draws a scene once per seed; the same call again (from the world and its bots) is free. */
export const drawScene = (scene: SceneDef, seed: string, animated: boolean): Drawn => {
  const key = `${scene.id}|${seed}|${animated}`;
  let drawn = cache.get(key);
  if (!drawn) {
    let walk: Walk | undefined;
    const art = scene.draw({
      rand: seeded(seed),
      animated,
      walk: (h, step = 32) => {
        walk = { h, step };
        return h;
      },
    });
    drawn = { art, walk };
    if (cache.size >= 6) cache.delete(cache.keys().next().value!);
    cache.set(key, drawn);
  }
  return drawn;
};
