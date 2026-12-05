import React from 'react';
import { Flex } from 'antd';
import { useSettingsStore, selectActiveBots, selectSelectedBot, setSelectedBot } from '../../redux/settings';
import BotRail from './BotRail';
import HomeStage from './HomeStage';
import BotStage from './BotStage';

/** Simple mode home: start something, or look after one of your bots. */
const SimpleBots: React.FC = () => {
  const bots = useSettingsStore(selectActiveBots);
  const selectedId = useSettingsStore(selectSelectedBot)?.botId;
  // Read the live entry, so status changes show without reselecting.
  const selected = bots.find((b) => b.botId === selectedId);

  return (
    <Flex data-world-through style={{ height: '100%' }}>
      <BotRail bots={bots} selected={selected?.botId} onSelect={setSelectedBot} />
      <div data-world-through style={{ flex: 1, minWidth: 0 }}>
        {selected ? <BotStage key={selected.botId} bot={selected} /> : <HomeStage />}
      </div>
    </Flex>
  );
};

export default SimpleBots;
