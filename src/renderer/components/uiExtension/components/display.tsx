import { CSSProperties, FC, useContext, useMemo, useState } from 'react';
import {
  Alert as AntAlert,
  Avatar,
  Descriptions,
  Empty as AntEmpty,
  Flex,
  Image as AntImage,
  Progress as AntProgress,
  Skeleton,
  Table as AntTable,
  Tag as AntTag,
  Tooltip as AntTooltip,
  Typography,
  theme,
} from 'antd';
import textures from '../../other/botSideBar/panelTabs/inventory/textures.json';
import {
  elementProp,
  isSafeImageUrl,
  parseMcText,
  playerHeadUrl,
  playerSkinUrl,
  type UiNode,
  type UiPropValue,
} from 'common/uiExtension';
import { Children, NodeView, UiViewContext, useHandler, type UiComponentProps } from '../UiView';
import { icon, num, records, str, tagColor, toneColor } from './style';

const TEXT_TYPES = new Set(['secondary', 'success', 'warning', 'danger']);

/** Text content of the children, for components that take plain text. */
const textOf = (c?: UiNode[]) => (c ?? []).filter((n): n is string => typeof n === 'string').join('');

export const Text: FC<UiComponentProps> = ({ p, c }) => {
  const { token } = theme.useToken();
  const size = { small: token.fontSizeSM, large: token.fontSizeLG }[str(p.size)];
  return (
    <Typography.Text
      type={TEXT_TYPES.has(str(p.type)) ? (p.type as 'secondary') : undefined}
      strong={!!p.strong}
      italic={!!p.italic}
      code={!!p.code}
      delete={!!p.strike}
      copyable={p.copyable ? { text: textOf(c) } : undefined}
      ellipsis={p.ellipsis ? { tooltip: textOf(c) } : undefined}
      style={{ color: toneColor(token, p.color), fontSize: size, fontVariantNumeric: p.mono ? 'tabular-nums' : undefined }}
    >
      <Children nodes={c} />
    </Typography.Text>
  );
};

export const Title: FC<UiComponentProps> = ({ p, c }) => {
  const level = Math.min(5, Math.max(1, num(p.level) ?? 5)) as 1 | 2 | 3 | 4 | 5;
  return (
    <Typography.Title level={level} style={{ margin: 0 }}>
      <Children nodes={c} />
    </Typography.Title>
  );
};

/** Minecraft-formatted text (`§a`, `&l`, `&#ff8800`). */
export const McText: FC<UiComponentProps> = ({ p, c }) => {
  const { token } = theme.useToken();
  const spans = useMemo(() => parseMcText(str(p.text) || textOf(c)), [p.text, c]);
  // White and near-white codes are unreadable on a light background.
  const light = token.colorBgContainer.toLowerCase() === '#ffffff';
  return (
    <Typography.Text style={{ fontWeight: p.strong ? 600 : undefined }}>
      {spans.map((span, i) => (
        <span
          key={i}
          style={{
            color: light && (span.color === '#FFFFFF' || span.color === '#FFFF55') ? token.colorText : span.color,
            fontWeight: span.bold ? 700 : undefined,
            fontStyle: span.italic ? 'italic' : undefined,
            textDecoration: [span.underline && 'underline', span.strike && 'line-through'].filter(Boolean).join(' ') || undefined,
          }}
        >
          {span.text}
        </span>
      ))}
    </Typography.Text>
  );
};

export const Stat: FC<UiComponentProps> = ({ p }) => {
  const { token } = theme.useToken();
  const color = toneColor(token, p.tone) ?? token.colorPrimary;
  const delta = p.delta;
  const deltaNumber = num(delta);
  const deltaColor = deltaNumber === undefined ? token.colorTextSecondary : deltaNumber >= 0 ? token.colorSuccess : token.colorError;
  const deltaText = deltaNumber === undefined ? str(delta) : `${deltaNumber >= 0 ? '▲' : '▼'} ${Math.abs(deltaNumber).toLocaleString()}`;
  const glyph = icon(p.icon);
  const body = (
    <Flex vertical gap={token.paddingXXS} style={{ minWidth: 0 }}>
      <Flex align="center" gap={token.paddingXS}>
        {glyph && (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              width: 24,
              height: 24,
              borderRadius: token.borderRadiusSM,
              background: `color-mix(in srgb, ${color} 15%, transparent)`,
              color,
            }}
          >
            {glyph}
          </span>
        )}
        <Typography.Text type="secondary" ellipsis>{str(p.label)}</Typography.Text>
      </Flex>
      <Flex align="baseline" gap={token.paddingXS} wrap>
        <Typography.Text strong style={{ fontSize: token.fontSizeHeading4, lineHeight: 1.25, fontVariantNumeric: 'tabular-nums' }}>
          {str(p.prefix)}
          {typeof p.value === 'number' ? p.value.toLocaleString() : str(p.value, '–')}
          {str(p.suffix)}
        </Typography.Text>
        {deltaText && <Typography.Text style={{ color: deltaColor, fontSize: token.fontSizeSM }}>{deltaText}</Typography.Text>}
      </Flex>
    </Flex>
  );
  return p.hint ? <AntTooltip title={str(p.hint)}>{body}</AntTooltip> : body;
};

export const Tag: FC<UiComponentProps> = ({ p, c }) => (
  <AntTag color={tagColor(p.tone ?? p.color)} icon={icon(p.icon)} style={{ marginInlineEnd: 0 }}>
    <Children nodes={c} />
  </AntTag>
);

export const Progress: FC<UiComponentProps> = ({ p }) => {
  const { token } = theme.useToken();
  const percent = Math.min(100, Math.max(0, num(p.percent) ?? 0));
  const label = str(p.label);
  return (
    <AntProgress
      percent={percent}
      type={p.type === 'circle' ? 'circle' : 'line'}
      size={p.type === 'circle' ? num(p.size) ?? 64 : 'small'}
      strokeColor={toneColor(token, p.tone)}
      format={label ? () => label : undefined}
      showInfo={p.showInfo !== false}
    />
  );
};

const cellNode = (value: UiPropValue | undefined) => {
  const element = elementProp(value);
  if (element) return <NodeView node={element} />;
  if (typeof value === 'number') return value.toLocaleString();
  return str(value);
};

export const Details: FC<UiComponentProps> = ({ p }) => {
  return (
    <Descriptions
      size="small"
      column={num(p.columns) ?? 1}
      items={records(p.items).map((item, i) => ({ key: i, label: str(item.label), children: cellNode(item.value) }))}
    />
  );
};

type Row = Record<string, UiPropValue> & { key: string };

export const Table: FC<UiComponentProps> = ({ p }) => {
  const onRowClick = useHandler(p.onRowClick);
  const columns = records(p.columns).flatMap((column) => {
    const key = str(column.key);
    if (!key) return [];
    const align = (['left', 'center', 'right'] as const).find((a) => a === column.align);
    return [{
      key,
      dataIndex: key,
      title: str(column.title, key),
      align,
      width: num(column.width),
      ellipsis: !!column.ellipsis,
      render: (value: UiPropValue) => cellNode(value),
      sorter: column.sortable
        ? (a: Row, b: Row) => {
            const x = a[key];
            const y = b[key];
            if (typeof x === 'number' && typeof y === 'number') return x - y;
            return str(x).localeCompare(str(y));
          }
        : undefined,
    }];
  });
  const rows = records(p.rows).map((row, i) => ({ ...row, key: str(row.key) || String(i) }) as Row);
  const pageSize = p.pageSize === false ? undefined : num(p.pageSize) ?? 10;
  return (
    <AntTable<Row>
      size="small"
      columns={columns}
      dataSource={rows}
      pagination={pageSize && rows.length > pageSize ? { pageSize, size: 'small', showSizeChanger: false } : false}
      onRow={onRowClick ? (row) => ({ onClick: () => onRowClick(row.key), style: { cursor: 'pointer' } }) : undefined}
      locale={{ emptyText: str(p.empty) || undefined }}
      scroll={{ x: 'max-content' }}
    />
  );
};

type ListItem = Record<string, UiPropValue | undefined>;

const ListRow: FC<{ item: ListItem; divider: boolean; onClick?: () => void }> = ({ item, divider, onClick }) => {
  const { token } = theme.useToken();
  const [hover, setHover] = useState(false);
  const lead = elementProp(item.icon);
  const extra = elementProp(item.extra);
  return (
    <Flex
      align="center"
      gap="small"
      onClick={onClick}
      onMouseEnter={onClick && (() => setHover(true))}
      onMouseLeave={onClick && (() => setHover(false))}
      style={{
        padding: `${token.paddingXS}px ${onClick ? token.paddingXS : 0}px`,
        borderTop: divider ? `1px solid ${token.colorSplit}` : undefined,
        borderRadius: token.borderRadiusSM,
        background: hover ? token.colorFillTertiary : undefined,
        cursor: onClick ? 'pointer' : undefined,
      }}
    >
      {lead ? <NodeView node={lead} /> : <span style={{ color: token.colorTextSecondary }}>{icon(item.icon)}</span>}
      <Flex vertical style={{ flex: 1, minWidth: 0 }}>
        <Typography.Text ellipsis>{cellNode(item.title)}</Typography.Text>
        {item.description != null && (
          <Typography.Text type="secondary" ellipsis style={{ fontSize: token.fontSizeSM }}>
            {cellNode(item.description)}
          </Typography.Text>
        )}
      </Flex>
      {extra ? (
        // Clicks on a button in `extra` should not also click the row.
        <span onClick={(e) => e.stopPropagation()}><NodeView node={extra} /></span>
      ) : item.extra != null && <Typography.Text type="secondary">{cellNode(item.extra)}</Typography.Text>}
    </Flex>
  );
};

/** Compact rows: an icon, a title, a description and something on the right. */
export const List: FC<UiComponentProps> = ({ p }) => {
  const onClick = useHandler(p.onClick);
  const items = records(p.items);
  if (!items.length) return p.empty ? <Typography.Text type="secondary">{str(p.empty)}</Typography.Text> : null;
  return (
    <div>
      {items.map((item, i) => {
        const key = str(item.key) || String(i);
        return <ListRow key={key} item={item} divider={i > 0} onClick={onClick && (() => onClick(key))} />;
      })}
    </div>
  );
};

export const Image: FC<UiComponentProps> = ({ p }) => {
  const { token } = theme.useToken();
  if (!isSafeImageUrl(p.src)) return null;
  return (
    <AntImage
      src={p.src}
      alt={str(p.alt)}
      width={num(p.width)}
      height={num(p.height)}
      preview={false}
      referrerPolicy="no-referrer"
      style={{ borderRadius: num(p.radius) ?? token.borderRadiusSM, objectFit: 'contain' }}
    />
  );
};

export const Icon: FC<UiComponentProps> = ({ p }) => {
  const { token } = theme.useToken();
  return <span style={{ color: toneColor(token, p.tone), display: 'inline-flex' }}>{icon(p.name)}</span>;
};

export const PlayerHead: FC<UiComponentProps> = ({ p }) => {
  const name = str(p.name);
  const size = Math.min(256, Math.max(12, num(p.size) ?? 32));
  return name ? <Avatar shape="square" size={size} src={playerHeadUrl(name, size * 2)} alt={name} /> : null;
};

export const PlayerSkin: FC<UiComponentProps> = ({ p }) => {
  const name = str(p.name);
  if (!name) return null;
  return (
    <img
      src={playerSkinUrl(name)}
      alt={name}
      referrerPolicy="no-referrer"
      style={{ height: Math.min(400, num(p.height) ?? 160), imageRendering: 'pixelated', objectFit: 'contain' }}
    />
  );
};

/** A player name that opens that player's profile when clicked. */
export const PlayerName: FC<UiComponentProps> = ({ p }) => {
  const { openPlayer } = useContext(UiViewContext);
  const { token } = theme.useToken();
  const name = str(p.name);
  if (!name) return null;
  return (
    <Typography.Link onClick={() => openPlayer(name)}>
      <Flex align="center" gap={token.paddingXS} component="span">
        {p.head !== false && <Avatar shape="square" size={18} src={playerHeadUrl(name, 36)} />}
        {name}
      </Flex>
    </Typography.Link>
  );
};

export const Empty: FC<UiComponentProps> = ({ p, c }) => (
  <AntEmpty image={AntEmpty.PRESENTED_IMAGE_SIMPLE} description={str(p.description) || undefined}>
    {c?.length ? <Children nodes={c} /> : null}
  </AntEmpty>
);

export const Loading: FC<UiComponentProps> = ({ p }) => (
  <Skeleton active title={false} paragraph={{ rows: Math.min(12, Math.max(1, num(p.rows) ?? 3)) }} />
);

const TOOLTIP_STYLE: CSSProperties = { display: 'inline-flex' };

export const Tooltip: FC<UiComponentProps> = ({ p, c }) => (
  <AntTooltip title={str(p.title)}>
    <span style={TOOLTIP_STYLE}>
      <Children nodes={c} />
    </span>
  </AntTooltip>
);

export const Alert: FC<UiComponentProps> = ({ p }) => {
  const types = ['success', 'info', 'warning', 'error'] as const;
  const type = types.find((candidate) => candidate === p.tone) ?? 'info';
  return (
    <AntAlert
      type={type}
      title={str(p.message)}
      description={str(p.description) || undefined}
      showIcon={p.showIcon !== false}
    />
  );
};

const ITEM_TEXTURES = textures as Record<string, string>;

export const McItem: FC<UiComponentProps> = ({ p }) => {
  const { token } = theme.useToken();
  const rawName = str(p.name).trim().toLowerCase().replace(/^minecraft:/, '');
  if (!rawName) return null;
  const size = Math.min(64, Math.max(16, num(p.size) ?? 28));
  const count = num(p.count);
  const label = str(p.label);
  const src = ITEM_TEXTURES[rawName];
  const glyph = (
    <span
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        borderRadius: token.borderRadiusSM,
        background: token.colorFillTertiary,
        flexShrink: 0,
      }}
    >
      {src ? (
        <img
          src={src}
          alt={label || rawName}
          style={{ width: size - 4, height: size - 4, imageRendering: 'pixelated', objectFit: 'contain' }}
        />
      ) : (
        <Typography.Text type="secondary" style={{ fontSize: Math.max(10, Math.round(size * 0.4)) }}>
          ?
        </Typography.Text>
      )}
      {count != null && count > 1 && (
        <span
          style={{
            position: 'absolute',
            right: 1,
            bottom: 0,
            fontSize: 10,
            fontWeight: 700,
            lineHeight: 1,
            color: token.colorText,
            background: token.colorBgElevated,
            padding: '0 2px',
            borderRadius: 2,
          }}
        >
          {Math.round(count)}
        </span>
      )}
    </span>
  );
  if (!label) return <AntTooltip title={rawName}>{glyph}</AntTooltip>;
  return (
    <Flex align="center" gap={token.paddingXS} component="span" style={{ display: 'inline-flex' }}>
      {glyph}
      <Typography.Text>{label}</Typography.Text>
    </Flex>
  );
};
