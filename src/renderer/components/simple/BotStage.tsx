import React, { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { Flex, Grid, Typography, theme } from 'antd';
import { MessageOutlined, StopOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { LuBackpack } from 'react-icons/lu';
import type { ActiveBotsType } from '../../../main/src/types';
import { useSettingsStore, selectActiveScriptsActions } from '../../redux/settings';
import useBotInfo from '../bot/useBotInfo';
import ChatMessage, { useChatClickHandler } from '../bot/ChatMessage';
import ChatBar, { type ChatBarHandle } from '../bot/ChatBar';
import { joinBotNow, stopBot } from '../bot/activeBotList/botActionConfigs';
import { Pips, Press, Sheet, Skin, onWorld } from './ui';
import { useBotChat } from './useBotChat';
import { botStatus } from './BotRail';

const InventoryWindow = lazy(() => import('../other/botSideBar/panelTabs/inventory/Inventory'));

type Bot = ActiveBotsType[number];

/** What the bot is busy with, in plain words. */
const useDoing = (bot: Bot) => {
  const actions = useSettingsStore(selectActiveScriptsActions)[bot.INSTANCE_ID];
  if (bot.status !== 'connected') return botStatus(bot);
  const latest = actions?.length ? actions[actions.length - 1].action : undefined;
  if (bot.SCRIPT_NAME === 'chat') return latest ?? 'Hanging out';
  return latest ? `${bot.SCRIPT_NAME} · ${latest}` : bot.SCRIPT_NAME;
};

/** The bot's latest lines, as speech bubbles beside it. */
const Bubbles: React.FC<{ botId: number }> = ({ botId }) => {
  const { token } = theme.useToken();
  const lines = useBotChat(botId, 3);
  const noop = useChatClickHandler(() => {});
  return (
    <Flex vertical align="flex-end" gap={token.marginXS} style={{ width: 340, minHeight: 0 }}>
      {lines.map(({ id, line }) => (
        <div
          key={id}
          className="sp-rise"
          style={{
            maxWidth: '100%',
            padding: `${token.paddingXS}px ${token.paddingSM}px`,
            borderRadius: '16px 16px 4px 16px',
            background: `${token.colorBgElevated}eb`,
            boxShadow: token.boxShadowSecondary,
            fontSize: 14,
            lineHeight: 1.45,
            overflowWrap: 'anywhere',
          }}
        >
          {/* Long server broadcasts stay a glance; the full text is in Chat. */}
          <div style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 3, overflow: 'hidden' }}>
            <ChatMessage line={line} onClick={noop} />
          </div>
        </div>
      ))}
    </Flex>
  );
};

const ChatSheet: React.FC<{ botId: number; username: string; onClose: () => void }> = ({ botId, username, onClose }) => {
  const { token } = theme.useToken();
  const lines = useBotChat(botId, 80);
  const box = useRef<HTMLDivElement>(null);
  const bar = useRef<ChatBarHandle>(null);
  const onClick = useChatClickHandler((text) => bar.current?.suggest(text));

  useLayoutEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length, lines[lines.length - 1]?.id]);

  return (
    <Sheet open onClose={onClose} title={username} width={720} footer={<ChatBar ref={bar} />}>
      <div
        ref={box}
        className="sp-scroll"
        style={{
          height: '52vh',
          overflow: 'auto',
          padding: token.padding,
          borderRadius: 18,
          background: token.colorBgLayout,
          fontSize: 14,
          lineHeight: 1.6,
        }}
      >
        {lines.length === 0 && <Typography.Text type="secondary">No messages yet</Typography.Text>}
        {lines.map(({ id, line }) => (
          <div key={id}>
            <ChatMessage line={line} onClick={onClick} />
          </div>
        ))}
      </div>
    </Sheet>
  );
};

/** One bot, standing in the world: its name, hearts, what it does, and big buttons to look after it. */
const BotStage: React.FC<{ bot: Bot }> = ({ bot }) => {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const info = useBotInfo(bot.botId);
  const doing = useDoing(bot);
  const [sheet, setSheet] = useState<'chat' | 'backpack' | null>(null);
  const online = bot.status === 'connected';
  const close = () => setSheet(null);

  return (
    <Flex
      align="flex-end"
      justify="space-between"
      gap={token.marginXL}
      style={{ height: '100%', boxSizing: 'border-box', padding: `${token.paddingLG}px ${token.paddingXL}px ${token.paddingXL + token.paddingSM}px` }}
    >
      <Flex vertical gap={token.marginLG} style={{ minWidth: 0 }}>
        <Flex vertical gap={token.marginSM} style={{ minWidth: 0 }}>
          <Typography.Title level={1} ellipsis style={{ margin: 0, fontSize: screens.md ? 56 : 36, lineHeight: 1.1, letterSpacing: -1, ...onWorld(token) }}>
            {bot.username}
          </Typography.Title>
          <Typography.Text ellipsis style={{ fontSize: 15, color: token.colorTextSecondary, ...onWorld(token) }}>
            {doing}
          </Typography.Text>
          {online && (info.health !== undefined || info.hunger !== undefined) && (
            <Flex wrap gap={token.marginMD} style={{ marginTop: token.marginXXS }}>
              {info.health !== undefined && <Pips kind="health" label="Health" value={info.health} />}
              {info.hunger !== undefined && <Pips kind="food" label="Food" value={info.hunger} />}
            </Flex>
          )}
        </Flex>
        <Flex gap={token.marginSM} wrap>
          {online ? (
            <>
              <Press size={64} tone="primary" icon={<MessageOutlined />} onClick={() => setSheet('chat')} style={{ minWidth: 200 }}>
                CHAT
              </Press>
              <Press size={64} icon={<LuBackpack />} onClick={() => setSheet('backpack')}>
                Backpack
              </Press>
            </>
          ) : (
            bot.status === 'queued' && (
              <Press size={64} tone="primary" icon={<ThunderboltOutlined />} onClick={() => joinBotNow(bot)} style={{ minWidth: 200 }}>
                JOIN NOW
              </Press>
            )
          )}
          <Press size={64} icon={<StopOutlined />} onClick={() => stopBot(bot)} style={{ color: token.colorError }}>
            Leave
          </Press>
        </Flex>
      </Flex>

      {screens.lg && (
        <Flex align="flex-end" gap={token.marginLG} style={{ flexShrink: 0, minHeight: 0, maxHeight: '100%' }}>
          {online && <Bubbles botId={bot.botId} />}
          <Skin username={bot.username} kind="body" size={screens.xl ? 288 : 224} className="sp-idle" style={{ filter: `drop-shadow(0 8px 20px ${token.colorBgLayout})` }} />
        </Flex>
      )}

      {sheet === 'chat' && <ChatSheet botId={bot.botId} username={bot.username} onClose={close} />}
      {sheet === 'backpack' && (
        <Sheet open onClose={close} title="Backpack" width={680}>
          <Suspense fallback={null}>
            <Flex justify="center">
              <InventoryWindow botId={bot.botId} username={bot.username} />
            </Flex>
          </Suspense>
        </Sheet>
      )}
    </Flex>
  );
};

export default BotStage;
