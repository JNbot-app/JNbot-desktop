import React, { useState } from 'react';
import { Flex, Popover, theme } from 'antd';
import { DownOutlined } from '@ant-design/icons';
import { AltGrid } from './AccountButton';

interface AltShowcaseProps {
  username: string;
  onSelect: (username: string) => void;
  /** Height of the skin in pixels. */
  height?: number;
}

/** The alt to play as, standing in the world; click to pick another. */
const AltShowcase: React.FC<AltShowcaseProps> = ({ username, onSelect, height = 260 }) => {
  const { token } = theme.useToken();
  const [open, setOpen] = useState(false);
  const bg = token.colorBgLayout;

  return (
    <Popover
      trigger="click"
      placement="leftBottom"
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
      <Flex
        vertical
        align="center"
        gap={token.marginSM}
        role="button"
        tabIndex={0}
        aria-label="Account"
        className="jn-tile"
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setOpen(true)}
        style={{ position: 'relative', cursor: 'pointer', flexShrink: 0 }}
      >
        {/* A soft halo keeps the skin readable on bright and dark worlds alike. */}
        <span
          aria-hidden
          style={{
            position: 'absolute',
            top: -height * 0.15,
            width: height,
            height: height * 1.2,
            background: `radial-gradient(closest-side, ${bg}b3, ${bg}00)`,
            pointerEvents: 'none',
          }}
        />
        <img
          src={`https://crafthead.net/body/${username || 'MHF_Steve'}`}
          alt=""
          draggable={false}
          style={{
            position: 'relative',
            height,
            width: height / 2,
            imageRendering: 'pixelated',
            filter: `drop-shadow(0 0 1px ${bg}) drop-shadow(0 6px 18px ${bg}cc)`,
          }}
        />
        <span
          aria-hidden
          style={{
            position: 'relative',
            width: height * 0.45,
            height: 10,
            marginTop: -token.marginSM - 6,
            borderRadius: '50%',
            background: `radial-gradient(closest-side, ${bg}cc, ${bg}00)`,
          }}
        />
        <Flex
          align="center"
          gap={token.marginXS}
          style={{
            position: 'relative',
            padding: `${token.paddingXXS}px ${token.paddingSM}px`,
            borderRadius: token.borderRadiusLG,
            border: `1px solid ${token.colorBorderSecondary}`,
            background: `${token.colorBgContainer}d9`,
            backdropFilter: 'blur(12px)',
            color: token.colorText,
            fontWeight: token.fontWeightStrong,
          }}
        >
          {username || 'Pick an alt'}
          <DownOutlined style={{ fontSize: 10, color: token.colorTextTertiary }} />
        </Flex>
      </Flex>
    </Popover>
  );
};

export default AltShowcase;
