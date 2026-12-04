import React, { useId, useMemo } from 'react';
import { theme } from 'antd';
import { H, SCENE_CSS, W, sceneFor, seeded } from './scenes';

interface VersionSceneProps {
  version: string;
  /** Moving particles; off for thumbnails. */
  animated?: boolean;
  /** Fade into the page towards the bottom, behind the launcher's controls. */
  fade?: boolean;
}

/** Pixel-art world of the Minecraft update a version belongs to. */
const VersionScene: React.FC<VersionSceneProps> = ({ version, animated = false, fade = false }) => {
  const { token } = theme.useToken();
  const id = useId().replace(/:/g, '');
  const scene = sceneFor(version);
  const art = useMemo(
    () => scene.draw({ rand: seeded(version), animated }),
    [scene, version, animated],
  );

  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMax slice"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}
    >
      {animated && <style>{SCENE_CSS}</style>}
      <defs>
        <linearGradient id={`${id}sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={scene.sky[0]} />
          <stop offset="1" stopColor={scene.sky[1]} />
        </linearGradient>
        {fade && (
          <linearGradient id={`${id}fade`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0.55" stopColor={token.colorBgLayout} stopOpacity="0" />
            <stop offset="1" stopColor={token.colorBgLayout} stopOpacity="0.92" />
          </linearGradient>
        )}
      </defs>
      <rect width={W} height={H} fill={`url(#${id}sky)`} />
      {art}
      {fade && <rect width={W} height={H} fill={`url(#${id}fade)`} />}
    </svg>
  );
};

export default VersionScene;
