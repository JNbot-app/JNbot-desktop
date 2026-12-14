import { useCallback, useState } from 'react';
import { useSettingsStore, selectScripts, updateScriptSettings } from '../../redux/settings';

const FALLBACK_VERSION = '1.8.9';

/** The account Join uses: the last one joined. */
export const useJoinAccount = () =>
  useSettingsStore((s) => s.settings.scripts?.chat?.username || s.alts[0]?.username || '');

/** Join the server with one account, as a bot that only chats. */
export const useJoin = () => {
  const scripts = useSettingsStore(selectScripts);
  const version = useSettingsStore((s) => s.settings.scripts?.chat?.version || FALLBACK_VERSION);
  const [joining, setJoining] = useState(false);

  const join = useCallback(
    async (username: string) => {
      if (!username) return;
      updateScriptSettings({ optionId: 'username', value: username, scriptName: 'chat' });
      setJoining(true);
      try {
        await scripts.startScript({ script: 'chat', arguments: { username, version } });
      } finally {
        setJoining(false);
      }
    },
    [scripts, version],
  );

  return { join, joining };
};
