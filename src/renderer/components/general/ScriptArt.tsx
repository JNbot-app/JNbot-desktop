import React, { useMemo } from 'react';
import { theme } from 'antd';

// Theme preset hues; each plugin without a banner gets one, so tiles read as faces, not empty slots.
const HUES = ['green', 'gold', 'cyan', 'volcano', 'purple', 'lime', 'magenta', 'geekblue', 'orange'] as const;

const hash = (name: string) => {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** A mirrored 5x5 pixel emblem from a name. */
const emblem = (h: number) => {
  let d = '';
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 3; x++)
      if ((h >>> (y * 3 + x)) & 1) {
        d += `M${x} ${y}h1v1h-1z`;
        if (x < 2) d += `M${4 - x} ${y}h1v1h-1z`;
      }
  return d || 'M2 2h1v1h-1z';
};

/**
 * A plugin's banner as a square, or its pixel emblem on a quiet tile when it
 * has none. `cover` fills its box instead (a card's header), emblem centred.
 */
const ScriptArt: React.FC<{ name?: string; banner?: string; size?: number | string; cover?: boolean; radius?: number }> = ({
  name,
  banner,
  size = '100%',
  cover,
  radius,
}) => {
  const { token } = theme.useToken();
  const fluid = typeof size === 'string';
  const h = useMemo(() => hash(name ?? ''), [name]);
  const d = useMemo(() => emblem(h), [h]);
  const hue = HUES[h % HUES.length];
  const tokens = token as unknown as Record<string, string>;
  const style: React.CSSProperties = cover
    ? { display: 'block', width: '100%', height: '100%', borderRadius: radius, objectFit: 'cover' }
    : {
        display: 'block',
        width: size,
        height: fluid ? undefined : size,
        aspectRatio: '1',
        flexShrink: 0,
        borderRadius: radius ?? (fluid ? 16 : 12),
        objectFit: 'cover',
      };
  if (banner) return <img src={banner} alt="" draggable={false} loading="lazy" decoding="async" style={style} />;
  return (
    <svg aria-hidden viewBox={cover ? '-4 -4 13 13' : '-2 -2 9 9'} shapeRendering="crispEdges" style={{ ...style, background: tokens[`${hue}2`] }}>
      <path d={d} fill={tokens[`${hue}6`]} />
    </svg>
  );
};

export default ScriptArt;
