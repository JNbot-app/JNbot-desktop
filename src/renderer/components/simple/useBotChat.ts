import { useEffect, useReducer, useRef } from 'react';
import botEvents from '../../utils/botEvents';
import botActionHandler from '../bot/botActionHandler';
import CircularBuffer from '../../../common/CircularBuffer';
import type { ChatData, ChatLine } from '../bot/types';

export type ChatEntry = { id: number; line: ChatLine };

/** The last `max` chat lines a bot saw, live. */
export const useBotChat = (botId: number | undefined, max: number) => {
  const buffer = useRef(new CircularBuffer<ChatEntry>(max));
  const nextId = useRef(0);
  const [, bump] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    buffer.current.clear();
    bump();
    if (!botId) return;
    const push = (line: ChatLine) => buffer.current.push({ id: nextId.current++, line });
    const unsub = botEvents.subscribe(
      botId,
      'chat',
      (msg: ChatData) => {
        if ('messages' in msg && Array.isArray(msg.messages)) {
          buffer.current.clear();
          msg.messages.forEach(push);
        } else if ('message' in msg) {
          push(msg.parts ? { message: msg.message, parts: msg.parts } : msg.message);
        }
        bump();
      },
      { throttle: 5 },
    );
    botActionHandler('chatPacket');
    return unsub;
  }, [botId]);

  return buffer.current.toArray();
};
