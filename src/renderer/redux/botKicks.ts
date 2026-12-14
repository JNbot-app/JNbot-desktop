import { create } from 'zustand';

/** Why each bot was last kicked, by botId, until it is back online. */
export const useBotKicks = create<Record<number, string>>(() => ({}));

const MAX_KICKS = 64;

export const recordKick = (botId: number, reason: string) =>
  useBotKicks.setState((kicks) => {
    const next: Record<number, string> = { ...kicks, [botId]: reason };
    const keys = Object.keys(next);
    if (keys.length > MAX_KICKS) {
      delete next[Number(keys[0])];
    }
    return next;
  }, true);

export const clearKick = (botId: number) =>
  useBotKicks.getState()[botId] !== undefined &&
  useBotKicks.setState((kicks) => {
    const { [botId]: _, ...rest } = kicks;
    return rest;
  }, true);
