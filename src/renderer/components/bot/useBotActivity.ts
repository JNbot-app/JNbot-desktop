import { useEffect, useState } from 'react';
import {
  BOT_ACTIVITY_EVENT,
  type BotActivitySnapshot,
} from 'common/botActivity';
import botEvents from '../../utils/botEvents';

export interface BotActivity extends BotActivitySnapshot {
  /** Host clock minus local clock, to turn host timestamps into local ones. */
  offset: number;
}

/** Live activity of the BotMachine driving `botId`; null until one reports. */
export default function useBotActivity(botId: number) {
  const [activity, setActivity] = useState<BotActivity | null>(null);

  useEffect(() => {
    setActivity(null);
    return botEvents.subscribe(
      botId,
      BOT_ACTIVITY_EVENT,
      (snapshot: BotActivitySnapshot) =>
        setActivity({ ...snapshot, offset: snapshot.now - Date.now() }),
    );
  }, [botId]);

  return activity;
}
