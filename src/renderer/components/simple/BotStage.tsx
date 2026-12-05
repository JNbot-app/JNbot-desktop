import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Flex, Grid, Typography, theme } from 'antd';
import { MessageOutlined, ThunderboltOutlined, WarningOutlined } from '@ant-design/icons';
import { LuBackpack, LuLogOut, LuMap } from 'react-icons/lu';
import type { ActiveBotsType } from '../../../main/src/types';
import { useSettingsStore, selectActiveScriptsActions } from '../../redux/settings';
import useBotInfo from '../bot/useBotInfo';
import useBotActivity, { type BotActivity } from '../bot/useBotActivity';
import { useBotKicks, clearKick } from '../../redux/botKicks';
import { activityWarning } from '../../../common/botActivity';
import useNow from '../../hooks/useNow';
import { useJoinQueueClock } from '../../utils/joinQueue';
import ChatMessage, { useChatClickHandler } from '../bot/ChatMessage';
import ChatBar, { type ChatBarHandle } from '../bot/ChatBar';
import { joinBotNow, stopBot } from '../bot/activeBotList/botActionConfigs';
import { Pips, Press, Sheet, onWorld } from './ui';
import { useBotChat } from './useBotChat';
import { botStatus } from './BotRail';
import BotControls from './BotControls';

const InventoryWindow = lazy(() => import('../other/botSideBar/panelTabs/inventory/Inventory'));
const BotMap = lazy(() => import('../bot/tabs/map/BotMap'));

type Bot = ActiveBotsType[number];

/** What the bot is busy with, in plain words: its BotMachine's task when it runs one. */
export const useDoing = (bot: Bot, activity: BotActivity | null) => {
  const actions = useSettingsStore(selectActiveScriptsActions)[bot.INSTANCE_ID];
  // Ticks only while the bot waits its turn to join.
  const now = useJoinQueueClock(bot.status === 'queued' && !!bot.joinAt);
  if (bot.status !== 'connected') return botStatus(bot, now);
  if (activity) {
    const task = activity.tasks[activity.active]?.name;
    const doing = [task ?? activity.name ?? bot.SCRIPT_NAME, activity.status].filter(Boolean).join(' · ');
    return activity.state === 'running' ? doing : `${activity.state === 'paused' ? 'Paused' : 'Done'} · ${doing}`;
  }
  const latest = actions?.length ? actions[actions.length - 1].action : undefined;
  if (bot.SCRIPT_NAME === 'chat') return latest ?? 'Hanging out';
  return latest ? `${bot.SCRIPT_NAME} · ${latest}` : bot.SCRIPT_NAME;
};

/** A warning when the BotMachine looks stuck; its tasks are in the bot's popover in the world. */
const ActivityWarning: React.FC<{ activity: BotActivity }> = ({ activity }) => {
  const { token } = theme.useToken();
  const now = useNow(1000);
  const warning = activityWarning(activity, Math.max(now + activity.offset, activity.now));
  return warning ? (
    <Typography.Text style={{ fontSize: 14, color: token.colorWarning, ...onWorld(token) }}>
      <WarningOutlined /> {warning}
    </Typography.Text>
  ) : null;
};

/** The bot's latest lines, as speech bubbles beside it. */
const Bubbles: React.FC<{ botId: number }> = ({ botId }) => {
  const { token } = theme.useToken();
  const lines = useBotChat(botId, 3);
  const noop = useChatClickHandler(() => {});
  return (
    <Flex vertical align="flex-end" gap={token.marginXS} style={{ width: 340, flexShrink: 0, minHeight: 0 }}>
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
          <ChatMessage line={line} onClick={noop} />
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
    <Sheet
      open
      onClose={onClose}
      title={username}
      width={720}
      footer={<ChatBar ref={bar} />}
    >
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
  const activity = useBotActivity(bot.botId);
  const doing = useDoing(bot, activity);
  const kick = useBotKicks((kicks) => kicks[bot.botId]);
  const [sheet, setSheet] = useState<'chat' | 'inventory' | 'map' | null>(null);
  const online = bot.status === 'connected';
  const close = () => setSheet(null);

  useEffect(() => {
    if (online) clearKick(bot.botId);
  }, [online, bot.botId]);

  return (
    <Flex
      data-world-through
      align="flex-end"
      justify="space-between"
      gap={token.marginXL}
      style={{ height: '100%', boxSizing: 'border-box', padding: `${token.paddingLG}px ${token.paddingXL}px ${token.paddingXL + token.paddingSM}px` }}
    >
      <Flex data-world-through vertical gap={token.marginLG} style={{ minWidth: 0 }}>
        <Flex data-world-through vertical gap={token.marginSM} style={{ minWidth: 0 }}>
          {/* As wide as the name only, so the bot behind stays clickable. */}
          <Typography.Title level={1} ellipsis style={{ alignSelf: 'flex-start', maxWidth: '100%', margin: 0, fontSize: screens.md ? 56 : 36, lineHeight: 1.1, letterSpacing: -1, ...onWorld(token) }}>
            {bot.username}
          </Typography.Title>
          {/* A kicked bot says why; one rejoining also says it is joining. */}
          {!(kick && bot.status === 'failed') && (
            <Typography.Text ellipsis style={{ fontSize: 15, color: token.colorTextSecondary, ...onWorld(token) }}>
              {doing}
            </Typography.Text>
          )}
          {!online && kick && (
            <Typography.Text style={{ maxWidth: 560, fontSize: 15, color: token.colorError, overflowWrap: 'anywhere', ...onWorld(token) }}>
              Kicked: {kick}
            </Typography.Text>
          )}
          {online && activity && <ActivityWarning activity={activity} />}
          {/* Room is kept while the first info packet is on its way, so nothing jumps. */}
          {online && (
            <Flex data-world-through wrap gap={token.marginMD} style={{ marginTop: token.marginXXS, visibility: info.health === undefined ? 'hidden' : undefined }}>
              <Pips kind="health" label="Health" value={info.health ?? 20} />
              <Pips kind="food" label="Food" value={info.hunger ?? 20} />
            </Flex>
          )}
        </Flex>
        <Flex data-world-through gap={token.marginSM} wrap>
          {online ? (
            <>
              <Press size={64} tone="primary" icon={<MessageOutlined />} onClick={() => setSheet('chat')} style={{ minWidth: 200 }}>
                CHAT
              </Press>
              <Press size={64} icon={<LuBackpack />} onClick={() => setSheet('inventory')}>
                Inventory
              </Press>
              <Press size={64} icon={<LuMap />} onClick={() => setSheet('map')}>
                Map
              </Press>
            </>
          ) : (
            bot.status === 'queued' && (
              <Press size={64} tone="primary" icon={<ThunderboltOutlined />} onClick={() => joinBotNow(bot)} style={{ minWidth: 200 }}>
                JOIN NOW
              </Press>
            )
          )}
          <Press size={64} icon={<LuLogOut />} onClick={() => stopBot(bot)} style={{ color: token.colorError }}>
            Leave
          </Press>
        </Flex>
      </Flex>

      {screens.lg && online && <Bubbles botId={bot.botId} />}

      {sheet === 'chat' && <ChatSheet botId={bot.botId} username={bot.username} onClose={close} />}
      {sheet === 'map' && (
        <Sheet open onClose={close} title="Map" width={1240}>
          {/* Where the bot is, and beside it the controls to walk it around and click. */}
          <Flex gap={token.marginLG} align="flex-start">
            <div style={{ flex: 1, minWidth: 0 }}>
              <Suspense fallback={null}>
                <BotMap bot={bot} />
              </Suspense>
            </div>
            <BotControls botId={bot.botId} />
          </Flex>
        </Sheet>
      )}
      {sheet === 'inventory' && (
        <Sheet open bare onClose={close}>
          <Suspense fallback={null}>
            <InventoryWindow botId={bot.botId} username={bot.username} flush />
          </Suspense>
        </Sheet>
      )}
    </Flex>
  );
};

export default BotStage;
