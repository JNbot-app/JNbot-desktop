import type { MacroInfo } from 'main/src/types';
import workerScript from '../lib/workerScript';
import { iterateBots } from './iterateAlts';
import type { AltWithData } from 'common/types/pluginApi';
import type { Bot } from '../workerTypes';

/** Joins every selected alt in turn and runs the action on it with `runOnBot`. */
async function defaultActionRunner(
  actionInfo: MacroInfo,
  scriptOptions: Record<string, any>,
  runOnBot: (bot: Bot) => Promise<unknown>,
) {
  if (actionInfo?.scriptType !== 'action' && actionInfo?.language !== 'recording') {
    throw new Error('No action provided');
  }

  if (
    actionInfo.language === 'recording' &&
    !scriptOptions.account &&
    !scriptOptions.alts
  ) {
    workerScript.optionError(
      { field: 'account', message: 'Please select an account to replay with' },
      actionInfo,
    );
    workerScript.stop();
    return;
  }

  let alts = workerScript.getAlts({ fullAlts: false });
  const optionsWithAccount = {
    ...scriptOptions,
    alts: scriptOptions.account || scriptOptions.alts,
  };

  if (typeof scriptOptions.chunkLoadLimit === "boolean" && scriptOptions.chunkLoadLimit) {
    scriptOptions.chunkLoadLimit = 1
  } else if (typeof scriptOptions.chunkLoadLimit !== "number"  || scriptOptions.chunkLoadLimit <= 0) {
    scriptOptions.chunkLoadLimit = null
  }

  if (typeof scriptOptions.alt === 'string') {
    const selectedAlt = alts.find((alt) => alt.username === scriptOptions.alt);
    alts = [
      selectedAlt || ({
        username: scriptOptions.alt,
        data: { gkits: {}, ranks: {} },
      } satisfies AltWithData),
    ];
  }

  // Let the iterator filter the alts and handle the control buttons, joining
  // and per-alt cleanup.
  for await (const bot of iterateBots(alts, optionsWithAccount, {
    filter: true,
    showProgress: true,
    join: { gamemode: scriptOptions.gamemode, chunkLoadLimit: scriptOptions.chunkLoadLimit, login: true },
  })) {
    await runOnBot(bot);
  }

  global.log('Finished running ' + actionInfo.name, 'success');
  workerScript.stop();
}

export default defaultActionRunner;

