import type React from 'react';
import type { ActiveBotsType } from '../../../main/src/types';

/** Action plugins can be dragged from the shelf and dropped on a bot to run them on it. */
const TYPE = 'application/x-jn-action';

/** Props that make an element carry an action plugin. */
export const dragAction = (pluginId: string) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => {
    e.dataTransfer.setData(TYPE, pluginId);
    e.dataTransfer.effectAllowed = 'copy';
  },
});

/** Whether a drag carries an action an online bot can take. */
export const carriesAction = (e: DragEvent | React.DragEvent, bot?: ActiveBotsType[number]) =>
  !!e.dataTransfer?.types.includes(TYPE) && (!bot || bot.status === 'connected');

/** Runs the dropped action on the bot; true when it was sent. */
export const runDroppedAction = (e: DragEvent | React.DragEvent, bot: ActiveBotsType[number]) => {
  const id = e.dataTransfer?.getData(TYPE);
  if (!id || bot.status !== 'connected' || !bot.MESSAGE_ADDRESS) return false;
  window.messenger.send('BOT_ACTION', bot.MESSAGE_ADDRESS, { action: 'runScriptAction', data: [{ id, arg: [] }] });
  return true;
};
