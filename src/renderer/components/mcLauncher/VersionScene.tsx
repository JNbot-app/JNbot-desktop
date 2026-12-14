import React, { useId } from 'react';
import { theme } from 'antd';
import useWindowActive from '../../hooks/useWindowActive';
import { Clouds, H, W, SeasonContext, drawScene, lightScene, sceneFor, seeded, type SceneDef, type Sky } from './scenes';

interface VersionSceneProps {
  version: string;
  /** Draw this world instead of the version's own. */
  scene?: SceneDef;
  /** Layout seed; defaults to the version, so a version always draws the same world. */
  seed?: string;
  /** Moving particles; off for thumbnails. */
  animated?: boolean;
  /** Fade into the page towards the bottom, behind the launcher's controls. */
  fade?: boolean;
  /** A living sky: the clock, the weather and the season. */
  sky?: Sky;
}

const FILL: React.CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' };

const starField = (() => {
  const rand = seeded('stars');
  return Array.from({ length: 70 }, () => ({ x: Math.round(rand() * W), y: Math.round(rand() * 520), o: 0.35 + rand() * 0.65 }));
})();

/** Pixel-art world of the Minecraft update a version belongs to. */
const VersionScene: React.FC<VersionSceneProps> = ({ version, scene: chosen, seed, animated = false, fade = false, sky }) => {
  const { token } = theme.useToken();
  const id = useId().replace(/:/g, '');
  const active = useWindowActive();
  const scene = chosen ?? sceneFor(version);
  const { art } = drawScene(scene, seed ?? version, animated);
  const lit = lightScene(scene, sky);
  const season = sky && scene.seasonal ? sky.season : 'summer';

  const box = { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMax slice', style: FILL } as const;

  // The sky and the land are two layers: the land's day-night filter then sits on its own element,
  // which the GPU applies, instead of being redrawn on every frame a cloud or particle moves.
  return (
    <div aria-hidden className={animated && !active ? 'jn-paused' : undefined} style={{ position: 'absolute', inset: 0 }}>
      <svg {...box}>
        <defs>
          <linearGradient id={`${id}sky`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={lit.sky[0]} />
            <stop offset="1" stopColor={lit.sky[1]} />
          </linearGradient>
        </defs>
        <rect width={W} height={H} fill={`url(#${id}sky)`} />
        {lit.stars > 0.02 && (
          <g opacity={lit.stars} fill="#ffffff">
            {starField.map((s, i) => (
              <rect key={i} x={s.x} y={s.y} width={4} height={4} opacity={s.o} />
            ))}
          </g>
        )}
        {scene.sun && lit.sun?.shown && (
          <rect data-world="sun" x={lit.sun.x - scene.sun.size / 2} y={lit.sun.y - scene.sun.size / 2} width={scene.sun.size} height={scene.sun.size} fill={scene.sun.color} />
        )}
        {lit.moon?.shown && (
          <g data-world="sun">
            <rect x={lit.moon.x - 36} y={lit.moon.y - 36} width={72} height={72} fill="#e8ecf4" />
            <rect x={lit.moon.x - 20} y={lit.moon.y - 16} width={16} height={16} fill="#c8ccd8" />
            <rect x={lit.moon.x + 8} y={lit.moon.y + 12} width={12} height={12} fill="#c8ccd8" />
          </g>
        )}
      </svg>
      <svg {...box} style={lit.filter ? { ...FILL, filter: lit.filter, willChange: 'filter' } : FILL}>
        {scene.sun && scene.realm === 'overworld' && (
          <Clouds seed={seed ?? version} animated={animated} rain={sky?.weather === 'rain' || sky?.weather === 'thunder' || sky?.weather === 'snow'} />
        )}
        <SeasonContext.Provider value={season}>{art}</SeasonContext.Provider>
      </svg>
      {fade && <div style={{ ...FILL, background: `linear-gradient(transparent 55%, ${token.colorBgLayout}eb)` }} />}
    </div>
  );
};

export default VersionScene;
