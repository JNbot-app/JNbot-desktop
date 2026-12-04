import React, { useEffect, useMemo, useState } from 'react';
import { Avatar, Button, Empty, Flex, Input, Popover, theme } from 'antd';
import { DownOutlined, UserOutlined } from '@ant-design/icons';
import { useSettingsStore } from '../../redux/settings';
import './launcher.css';

export const altHead = (username: string) => `https://crafthead.net/avatar/${username}`;

interface AltGridProps {
  username: string;
  onSelect: (username: string) => void;
}

/**
 * Grid of skin heads to pick an alt from. Plain elements and lazy images keep
 * it instant with hundreds of alts.
 */
export const AltGrid: React.FC<AltGridProps> = ({ username, onSelect }) => {
  const { token } = theme.useToken();
  const alts = useSettingsStore((state) => state.alts);
  const [query, setQuery] = useState('');

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? alts.filter((a) => a.username.toLowerCase().includes(q)) : alts;
  }, [alts, query]);

  // The first screenful opens at once; the rest follows on the next frame.
  const [all, setAll] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setAll(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <Flex vertical gap={token.marginSM} style={{ width: 340, maxWidth: '80vw' }}>
      {alts.length > 9 && (
        <Input autoFocus allowClear placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
      )}
      {shown.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No alts" />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
            gap: token.marginXXS,
            maxHeight: 360,
            overflowY: 'auto',
          }}
        >
          {(all ? shown : shown.slice(0, 40)).map((alt) => {
            const active = alt.username === username;
            return (
              <button
                key={alt.username}
                type="button"
                className="jn-tile"
                aria-pressed={active}
                onClick={() => onSelect(alt.username)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: token.marginXXS,
                  padding: `${token.paddingXS}px ${token.paddingXXS}px`,
                  border: 0,
                  borderRadius: token.borderRadius,
                  cursor: 'pointer',
                  color: token.colorText,
                  background: active ? token.colorFillSecondary : 'transparent',
                  contentVisibility: 'auto',
                  containIntrinsicSize: '72px',
                }}
              >
                <img
                  src={altHead(alt.username)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  width={40}
                  height={40}
                  style={{ borderRadius: token.borderRadiusSM, imageRendering: 'pixelated' }}
                />
                <span
                  style={{
                    maxWidth: '100%',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    fontSize: token.fontSizeSM,
                  }}
                >
                  {alt.username}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </Flex>
  );
};

interface AccountButtonProps extends AltGridProps {
  size?: 'middle' | 'large';
}

/** Compact alt picker: the alt's head and name, opening the grid. */
const AccountButton: React.FC<AccountButtonProps> = ({ username, onSelect, size = 'large' }) => {
  const { token } = theme.useToken();
  const [open, setOpen] = useState(false);

  return (
    <Popover
      trigger="click"
      placement="bottomRight"
      open={open}
      onOpenChange={setOpen}
      arrow={false}
      content={
        <AltGrid
          username={username}
          onSelect={(name) => {
            onSelect(name);
            setOpen(false);
          }}
        />
      }
    >
      <Button size={size} aria-label="Account" style={{ paddingInlineStart: token.paddingXXS }}>
        <Flex align="center" gap={token.marginXS}>
          <Avatar
            shape="square"
            size={size === 'large' ? 30 : 22}
            src={username ? altHead(username) : undefined}
            icon={<UserOutlined />}
          />
          <span>{username || 'Pick an alt'}</span>
          <DownOutlined style={{ fontSize: 10, color: token.colorTextTertiary }} />
        </Flex>
      </Button>
    </Popover>
  );
};

export default AccountButton;
