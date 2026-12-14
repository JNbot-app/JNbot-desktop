import React, { useState } from 'react';
import { Flex, Popover, Tooltip, theme } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { LuArrowLeft, LuHouse } from 'react-icons/lu';
import type { ActiveBotsType } from '../../../main/src/types';
import { AltGrid } from '../mcLauncher/AccountButton';
import { formatJoinCountdown } from '../../utils/joinQueue';
import { Press, Skin, glass } from './ui';
import { useJoin, useJoinAccount } from './useJoin';
import { carriesAction, runDroppedAction } from './dropAction';

type Bot = ActiveBotsType[number];

/** How far the bot is with joining; give `now` to count down a queued join. */
export const botStatus = (bot: Bot, now?: number) =>
  bot.status === 'connected'
    ? 'Online'
    : bot.status === 'failed'
      ? 'Could not join'
      : bot.status === 'queued'
        ? now && bot.joinAt
          ? `Joins in ${formatJoinCountdown(bot.joinAt, now)}`
          : 'Waiting to join'
        : 'Joining';

const RING = 5;
const AROUND = 2 * Math.PI * RING;

/** When each queued bot started waiting, so its ring can show how far along the wait is. */
const queuedSince = new Map<number, number>();

/** The status dot; a queued bot's dot fills up as a ring until it is its turn. */
const StatusDot: React.FC<{ bot: Bot }> = ({ bot }) => {
  const { token } = theme.useToken();
  const queued = bot.status === 'queued' && !!bot.joinAt;
  if (!queued) queuedSince.delete(bot.botId);
  else if (!queuedSince.has(bot.botId)) queuedSince.set(bot.botId, Date.now());
  const color = bot.status === 'connected' ? token.colorSuccess : bot.status === 'failed' ? token.colorError : token.colorWarning;
  const box: React.CSSProperties = { position: 'absolute', right: -5, bottom: -5, width: 16, height: 16, borderRadius: '50%', boxSizing: 'border-box' };
  if (!queued) return <span aria-hidden style={{ ...box, background: color, border: `3px solid ${token.colorBgContainer}` }} />;

  return (
    <svg aria-hidden viewBox="0 0 16 16" style={{ ...box, background: token.colorBgContainer }}>
      <circle cx={8} cy={8} r={RING} fill="none" stroke={token.colorFillSecondary} strokeWidth={3} />
      <Ring key={bot.joinAt} start={queuedSince.get(bot.botId)!} end={bot.joinAt!} color={color} />
    </svg>
  );
};

/** Fills by itself with a CSS animation from how far the wait is when it appears; no timers, and re-renders don't restart it. */
const Ring: React.FC<{ start: number; end: number; color: string }> = ({ start, end, color }) => {
  const [from] = useState(() => {
    const now = Date.now();
    return { done: Math.min(1, (now - start) / Math.max(1, end - start)), left: Math.max(0, end - now) };
  });
  return (
    <circle
      className="sp-ring"
      cx={8}
      cy={8}
      r={RING}
      fill="none"
      stroke={color}
      strokeWidth={3}
      strokeDasharray={AROUND}
      strokeDashoffset={AROUND * (1 - from.done)}
      transform="rotate(-90 8 8)"
      style={{ animationDuration: `${from.left}ms` }}
    />
  );
};

const Tile: React.FC<{ active: boolean; label: string; onClick: () => void; bot?: Bot; children: React.ReactNode }> = ({
  active,
  label,
  onClick,
  bot,
  children,
}) => {
  const { token } = theme.useToken();
  // A bot's head takes actions dropped on it, like the bot in the world.
  const [target, setTarget] = useState(false);
  const drop = bot && {
    onDragOver: (e: React.DragEvent) => {
      if (!carriesAction(e, bot)) return;
      e.preventDefault();
      setTarget(true);
    },
    onDragLeave: () => setTarget(false),
    onDrop: (e: React.DragEvent) => {
      setTarget(false);
      if (runDroppedAction(e, bot)) e.preventDefault();
    },
  };
  const lit = active || target;
  return (
    <Tooltip title={label} placement="right">
      <button
        type="button"
        className="sp-press"
        aria-label={label}
        aria-pressed={active}
        onClick={onClick}
        {...drop}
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
          background: lit ? token.colorPrimaryBg : token.colorFillTertiary,
          border: `3px solid ${lit ? token.colorPrimary : 'transparent'}`,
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

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        flexShrink: 0,
        height: '100%',
        boxSizing: 'border-box',
        padding: `${token.padding}px 0 ${token.padding}px ${token.padding}px`,
      }}
    >
      <Flex
        vertical
        align="center"
        gap={token.marginSM}
        className="sp-scroll"
        style={{
          width: 84,
          maxHeight: '100%',
          boxSizing: 'border-box',
          padding: `${token.paddingSM}px 0`,
          overflowY: 'auto',
          overflowX: 'hidden',
          borderRadius: 24,
          ...glass(token),
        }}
      >
      {/* On a bot it turns into the way back to all of them. */}
      <Tile active={selected === undefined} label={selected === undefined ? 'Home' : 'Back to all bots'} onClick={() => onSelect(null)}>
        {selected === undefined ? <LuHouse /> : <LuArrowLeft />}
      </Tile>
      {bots.map((bot) => (
        <Tile key={bot.botId} active={bot.botId === selected} label={`${bot.username} · ${botStatus(bot)}`} bot={bot} onClick={() => onSelect(bot)}>
          <Skin username={bot.username} size={32} style={{ borderRadius: 6, opacity: bot.status === 'connected' ? 1 : 0.6 }} />
          <StatusDot bot={bot} />
        </Tile>
      ))}
      <Flex vertical align="center" gap={token.marginXXS}>
        <Popover
          trigger="click"
          placement="rightTop"
          arrow={false}
          title="Join with"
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
          <Press size={56} aria-label="Join with an account" icon={<PlusOutlined />} style={{ borderRadius: 18, background: 'transparent', border: `2px dashed ${token.colorBorder}`, boxShadow: 'none', marginBottom: 0, color: token.colorTextSecondary }} />
        </Popover>
        <span aria-hidden style={{ fontSize: 13, fontWeight: 600, color: token.colorTextSecondary }}>
          Join
        </span>
      </Flex>
      </Flex>
    </div>
  );
};

export default BotRail;
