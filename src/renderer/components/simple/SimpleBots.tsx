import React, { useEffect } from 'react';
import { Flex } from 'antd';
import { useSettingsStore, selectActiveBots, selectSelectedBot, setSelectedBot } from '../../redux/settings';
import BotRail from './BotRail';
import HomeStage from './HomeStage';
import BotStage from './BotStage';
import ClientStage from './ClientStage';

/** Simple mode home: start something, or look after one of your bots. */
const SimpleBots: React.FC = () => {
  const bots = useSettingsStore(selectActiveBots);
  const selectedId = useSettingsStore(selectSelectedBot)?.botId;
  // Read the live entry, so status changes show without reselecting.
  const selected = bots.find((b) => b.botId === selectedId);
  const onBot = !!selected;

  // Escape goes back to all bots, unless it closes something open first.
  useEffect(() => {
    if (!onBot) return;
    const onKey = (e: KeyboardEvent) => {
      const open = document.querySelector('[role="dialog"], .ant-popover:not(.ant-popover-hidden)');
      if (e.key === 'Escape' && !open && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) setSelectedBot(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBot]);

  return (
    <Flex data-world-through style={{ height: '100%' }}>
      <BotRail bots={bots} selected={selected?.botId} onSelect={setSelectedBot} />
      <div data-world-through style={{ flex: 1, minWidth: 0 }}>
        {/* A game the player launched isn't a bot: it gets its own controls. */}
        {selected?.origin === 'minecraft' ? (
          <ClientStage key={selected.botId} bot={selected} />
        ) : selected ? (
          <BotStage key={selected.botId} bot={selected} />
        ) : (
          <HomeStage />
        )}
      </div>
    </Flex>
  );
};

export default SimpleBots;
