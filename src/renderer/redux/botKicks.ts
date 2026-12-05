import { create } from 'zustand';

/** Why each bot was last kicked, by botId, until it is back online. */
export const useBotKicks = create<Record<number, string>>(() => ({}));

export const recordKick = (botId: number, reason: string) => useBotKicks.setState({ [botId]: reason });

export const clearKick = (botId: number) =>
  useBotKicks.getState()[botId] !== undefined &&
  useBotKicks.setState((kicks) => {
    const { [botId]: _, ...rest } = kicks;
    return rest;
  }, true);
