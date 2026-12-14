import type { FC } from 'react';
import { useState } from 'react';
import { Card as AntCard, Collapse as AntCollapse, Divider as AntDivider, Flex, Tabs as AntTabs, theme } from 'antd';
import { elementProp, type UiPropValue } from 'common/uiExtension';
import { Children, NodeView, useHandler, type UiComponentProps } from '../UiView';
import { GAP, icon, num, records, str } from './style';

const ALIGN: Record<string, string> = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch', baseline: 'baseline' };
const JUSTIFY: Record<string, string> = { start: 'flex-start', center: 'center', end: 'flex-end', between: 'space-between', around: 'space-around' };

const gapOf = (value: UiPropValue | undefined) => num(value) ?? GAP[str(value)] ?? 'small';

export const Stack: FC<UiComponentProps> = ({ p, c }) => (
  <Flex
    vertical={p.direction !== 'horizontal'}
    gap={gapOf(p.gap)}
    align={ALIGN[str(p.align)]}
    justify={JUSTIFY[str(p.justify)]}
    wrap={p.wrap ? 'wrap' : undefined}
    style={p.direction === 'horizontal' ? undefined : { minWidth: 0 }}
  >
    <Children nodes={c} />
  </Flex>
);

/** Columns that wrap to fit: `minWidth` per column, or a fixed `columns` count. */
export const Grid: FC<UiComponentProps> = ({ p, c }) => {
  const { token } = theme.useToken();
  const columns = num(p.columns);
  const gap = num(p.gap) ?? { none: 0, small: token.marginXS, large: token.marginLG }[str(p.gap)] ?? token.margin;
  const min = Math.max(80, num(p.minWidth) ?? 200);
  return (
    <div
      style={{
        display: 'grid',
        gap,
        gridTemplateColumns: columns
          ? `repeat(${Math.min(12, Math.max(1, Math.round(columns)))}, minmax(0, 1fr))`
          : `repeat(auto-fill, minmax(min(100%, ${min}px), 1fr))`,
      }}
    >
      <Children nodes={c} />
    </div>
  );
};

export const Card: FC<UiComponentProps> = ({ p, c }) => {
  const onClick = useHandler(p.onClick);
  const extra = elementProp(p.extra);
  return (
    <AntCard
      size="small"
      title={str(p.title) || undefined}
      // Any `extra` makes AntD draw a header, so leave it out when there is none.
      extra={extra && <NodeView node={extra} />}
      hoverable={!!onClick}
      onClick={onClick ? () => onClick() : undefined}
      style={{ height: p.fill ? '100%' : undefined, minWidth: 0 }}
    >
      <Children nodes={c} />
    </AntCard>
  );
};

export const Tabs: FC<UiComponentProps> = ({ p }) => {
  const onChange = useHandler(p.onChange);
  const [local, setLocal] = useState(() => str(p.defaultValue) || undefined);
  const active = str(p.value) || local;
  return (
    <AntTabs
      size="small"
      activeKey={active}
      onChange={(key) => {
        setLocal(key);
        onChange?.(key);
      }}
      items={records(p.items).flatMap((item) => {
        const key = str(item.key);
        if (!key) return [];
        return [{
          key,
          label: str(item.label, key),
          icon: icon(item.icon),
          children: <NodeView node={elementProp(item.children)} />,
        }];
      })}
    />
  );
};

export const Collapse: FC<UiComponentProps> = ({ p }) => {
  const defaultKeys = Array.isArray(p.defaultActiveKey)
    ? p.defaultActiveKey.map((k) => str(k)).filter(Boolean)
    : str(p.defaultActiveKey)
      ? [str(p.defaultActiveKey)]
      : undefined;
  return (
    <AntCollapse
      size="small"
      accordion={!!p.accordion}
      defaultActiveKey={defaultKeys}
      items={records(p.items).flatMap((item) => {
        const key = str(item.key);
        if (!key) return [];
        const extra = elementProp(item.extra);
        return [{
          key,
          label: str(item.label, key),
          extra: extra ? <NodeView node={extra} /> : undefined,
          children: <NodeView node={elementProp(item.children)} />,
        }];
      })}
    />
  );
};

export const Divider: FC<UiComponentProps> = ({ c }) => (
  <AntDivider titlePlacement="start" style={{ margin: '4px 0' }} plain>
    {c?.length ? <Children nodes={c} /> : null}
  </AntDivider>
);
