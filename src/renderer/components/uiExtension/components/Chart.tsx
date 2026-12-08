import type { FC } from 'react';
import { useMemo, useState } from 'react';
import { Flex, Typography, theme } from 'antd';
import type { UiPropValue } from 'common/uiExtension';
import type { UiComponentProps } from '../UiView';
import { num, records, str, toneColor } from './style';

interface Series {
  name: string;
  color: string;
  values: number[];
}

const WIDTH = 600;
const PAD = 4;

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

function points(value: UiPropValue | undefined) {
  return (Array.isArray(value) ? value : []).flatMap((entry) => {
    if (typeof entry === 'number') return [{ x: '', y: entry }];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const point = entry as Record<string, UiPropValue>;
    const y = num(point.y ?? point.value);
    return y === undefined ? [] : [{ x: str(point.x ?? point.label), y }];
  });
}

/**
 * Line, area or bar chart. `data` is one series of `{ x, y }` points (or plain
 * numbers); `series` is several `{ name, data, tone }`. Hover shows values.
 */
export const Chart: FC<UiComponentProps> = ({ p }) => {
  const { token } = theme.useToken();
  const [hover, setHover] = useState<number | null>(null);
  const height = Math.min(400, Math.max(48, num(p.height) ?? 140));
  const type = p.type === 'bar' ? 'bar' : p.type === 'area' ? 'area' : 'line';
  const palette = [token.colorPrimary, token.colorSuccess, token.colorWarning, token.colorError, token.purple, token.cyan];

  const { labels, series } = useMemo(() => {
    const raw = Array.isArray(p.series) ? records(p.series) : [{ name: p.name, data: p.data, tone: p.tone }];
    const parsed = raw.map((s) => ({ name: str(s.name), tone: s.tone, points: points(s.data) }));
    const longest = parsed.reduce((a, b) => (b.points.length > a.points.length ? b : a), parsed[0] ?? { points: [] });
    return {
      labels: longest.points.map((pt) => pt.x),
      series: parsed.map<Series>((s, i) => ({
        name: s.name,
        color: toneColor(token, s.tone) ?? palette[i % palette.length],
        values: s.points.map((pt) => pt.y),
      })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.series, p.data, p.name, p.tone, token]);

  const count = labels.length;
  if (!count) return null;
  const all = series.flatMap((s) => s.values);
  const max = Math.max(...all, type === 'bar' ? 0 : -Infinity);
  const min = type === 'bar' ? Math.min(0, ...all) : Math.min(...all);
  const span = max - min || 1;
  const y = (value: number) => PAD + (1 - (value - min) / span) * (height - PAD * 2);
  const step = count > 1 ? WIDTH / (count - 1) : WIDTH;
  const slot = WIDTH / count;
  const x = (i: number) => (type === 'bar' ? slot * i + slot / 2 : count > 1 ? step * i : WIDTH / 2);
  const format = (value: number) => (Math.abs(value) >= 10_000 ? compact.format(value) : value.toLocaleString());

  return (
    <Flex vertical gap={token.paddingXXS} style={{ minWidth: 0 }}>
      <div style={{ position: 'relative' }}>
        <svg
          viewBox={`0 0 ${WIDTH} ${height}`}
          preserveAspectRatio="none"
          style={{ width: '100%', height, display: 'block', overflow: 'visible' }}
          onMouseLeave={() => setHover(null)}
          onMouseMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            const ratio = (event.clientX - box.left) / box.width;
            setHover(Math.min(count - 1, Math.max(0, type === 'bar' ? Math.floor(ratio * count) : Math.round(ratio * (count - 1)))));
          }}
        >
          <line x1={0} x2={WIDTH} y1={y(Math.max(min, 0))} y2={y(Math.max(min, 0))} stroke={token.colorBorderSecondary} vectorEffect="non-scaling-stroke" />
          {type === 'bar'
            ? series.map((s, si) =>
                s.values.map((value, i) => {
                  const width = (slot * 0.7) / series.length;
                  const left = slot * i + slot * 0.15 + width * si;
                  const top = Math.min(y(value), y(0));
                  return (
                    <rect
                      key={`${si}-${i}`}
                      x={left}
                      y={top}
                      width={width}
                      height={Math.max(1, Math.abs(y(0) - y(value)))}
                      rx={2}
                      fill={s.color}
                      opacity={hover === null || hover === i ? 1 : 0.5}
                    />
                  );
                }),
              )
            : series.map((s, si) => {
                const line = s.values.map((value, i) => `${i ? 'L' : 'M'}${x(i)},${y(value)}`).join('');
                return (
                  <g key={si}>
                    {type === 'area' && (
                      <path d={`${line}L${x(s.values.length - 1)},${height}L${x(0)},${height}Z`} fill={s.color} opacity={0.15} />
                    )}
                    <path d={line} fill="none" stroke={s.color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
                  </g>
                );
              })}
          {hover !== null && type !== 'bar' && (
            <line x1={x(hover)} x2={x(hover)} y1={0} y2={height} stroke={token.colorTextQuaternary} vectorEffect="non-scaling-stroke" />
          )}
        </svg>
        {hover !== null && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: `${(x(hover) / WIDTH) * 100}%`,
              transform: `translateX(${x(hover) / WIDTH > 0.6 ? '-105%' : '5%'})`,
              background: token.colorBgElevated,
              boxShadow: token.boxShadowSecondary,
              borderRadius: token.borderRadiusSM,
              padding: `${token.paddingXXS}px ${token.paddingXS}px`,
              pointerEvents: 'none',
              whiteSpace: 'nowrap',
              fontSize: token.fontSizeSM,
            }}
          >
            {labels[hover] && <div style={{ color: token.colorTextSecondary }}>{labels[hover]}</div>}
            {series.map((s, si) =>
              s.values[hover] === undefined ? null : (
                <div key={si} style={{ color: s.color }}>
                  {s.name ? `${s.name}: ` : ''}
                  {format(s.values[hover])}
                </div>
              ),
            )}
          </div>
        )}
      </div>
      <Flex justify="space-between">
        <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>{labels[0]}</Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
          {format(min)} – {format(max)}
        </Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>{count > 1 ? labels[count - 1] : ''}</Typography.Text>
      </Flex>
    </Flex>
  );
};
