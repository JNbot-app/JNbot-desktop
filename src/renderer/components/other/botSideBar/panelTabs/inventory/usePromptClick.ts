import { useChatClickHandler } from '../../../../bot/ChatMessage';
import type { ChatClick } from '../../../../bot/types';
import botEvents from '../../../../../utils/botEvents';

/**
 * Click events in books/dialogs: commands go to this bot, `custom` ones run in the worker
 * (see McRun), the rest behave like chat clicks.
 */
export default function usePromptClick(botId: number) {
  const handleClick = useChatClickHandler(() => {}); // No chat bar to suggest into
  return (click: { action: string; value: string }) => {
    if (click.action === 'run_command')
      botEvents.action(botId, 'chatMessage', click.value);
    else if (click.action === 'custom')
      botEvents.action(botId, 'promptClick', Number(click.value));
    else handleClick(click as ChatClick);
  };
}
