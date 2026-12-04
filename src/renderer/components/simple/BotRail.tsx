import React, { useState } from 'react';
import { Flex, Popover, Tooltip, theme } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { LuHouse } from 'react-icons/lu';
import type { ActiveBotsType } from '../../../main/src/types';
import { AltGrid } from '../mcLauncher/AccountButton';
import { Press, Skin } from './ui';
import { useJoin, useJoinAccount } from './useJoin';

type Bot = ActiveBotsType[number];

export const botStatus = (bot: Bot) =>
  bot.status === 'connected' ? 'Online' : bot.status === 'failed' ? 'Could not join' : bot.status === 'queued' ? 'Waiting to join' : 'Joining';

const Tile: React.FC<{ active: boolean; label: string; onClick: () => void; children: React.ReactNode }> = ({
  active,
  label,
  onClick,
  children,
}) => {
  const { token } = theme.useToken();
  return (
    <Tooltip title={label} placement="right">
      <button
        type="button"
        className="sp-press"
        aria-label={label}
        aria-pressed={active}
        onClick={onClick}
        style={{
          position: 'relative',
          display: 'grid',
          placeItems: 'center',
          width: 56,
          height: 56,
          flexShrink: 0,
          padding: 0,
          cursor: 'pointer',
          borderRadius: 18,
          color: token.colorText,
          fontSize: 22,
          background: active ? token.colorPrimaryBg : token.colorFillTertiary,
          border: `3px solid ${active ? token.colorPrimary : 'transparent'}`,
        }}
      >
        {children}
      </button>
    </Tooltip>
  );
};

/** Home, then one head per bot in the world, then a way to join another. */
const BotRail: React.FC<{ bots: ActiveBotsType; selected?: number; onSelect: (bot: Bot | null) => void }> = ({
  bots,
  selected,
  onSelect,
}) => {
  const { token } = theme.useToken();
  const { join } = useJoin();
  const lastAccount = useJoinAccount();
  const [picking, setPicking] = useState(false);
  const dot = (bot: Bot) =>
    bot.status === 'connected' ? token.colorSuccess : bot.status === 'failed' ? token.colorError : token.colorWarning;

  return (
    <Flex
      vertical
      align="center"
      gap={token.marginSM}
      className="sp-scroll"
      style={{
        width: 84,
        flexShrink: 0,
        padding: `${token.padding}px 0`,
        overflowY: 'auto',
        background: `${token.colorBgContainer}cc`,
        borderRight: `1px solid ${token.colorBorderSecondary}`,
      }}
    >
      <Tile active={selected === undefined} label="Home" onClick={() => onSelect(null)}>
        <LuHouse />
      </Tile>
      {bots.map((bot) => (
        <Tile key={bot.botId} active={bot.botId === selected} label={`${bot.username} · ${botStatus(bot)}`} onClick={() => onSelect(bot)}>
          <Skin username={bot.username} size={32} style={{ borderRadius: 6, opacity: bot.status === 'connected' ? 1 : 0.6 }} />
          <span
            aria-hidden
            style={{
              position: 'absolute',
              right: -5,
              bottom: -5,
              width: 16,
              height: 16,
              borderRadius: '50%',
              background: dot(bot),
              border: `3px solid ${token.colorBgContainer}`,
            }}
          />
        </Tile>
      ))}
      <Popover
        trigger="click"
        placement="rightTop"
        arrow={false}
        open={picking}
        onOpenChange={setPicking}
        content={
          <AltGrid
            username={lastAccount}
            onSelect={(name) => {
              setPicking(false);
              join(name);
            }}
          />
        }
      >
        <Press size={56} aria-label="Join with an account" icon={<PlusOutlined />} style={{ borderRadius: 18, background: 'transparent', border: `2px dashed ${token.colorBorder}`, boxShadow: 'none', marginBottom: 0 }} />
      </Popover>
    </Flex>
  );
};

export default BotRail;
