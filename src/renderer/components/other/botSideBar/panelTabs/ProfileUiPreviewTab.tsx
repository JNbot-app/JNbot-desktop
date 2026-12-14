import type { FC } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { AutoComplete, Flex, Segmented, Select, theme } from 'antd';
import type { MacroInfo } from 'main/src/types';
import type { UiLogMessage, UiPreviewSource, UiSurface } from 'common/uiExtension';
import {
  selectActiveBots,
  selectActiveServerId,
  selectAlts,
  useSettingsStore,
} from 'renderer/redux/settings';
import ExtensionSurface from 'renderer/components/uiExtension/ExtensionSurface';

export interface PreviewProps {
  /** Live editor source — read fresh on every run. */
  codeRef: React.RefObject<string>;
  macroInfo: MacroInfo;
  /** Bumped by the editor's Run button to force a re-run. */
  nonce: number;
}

const SURFACES: { label: string; value: UiSurface }[] = [
  { label: 'Player', value: 'player' },
  { label: 'Dashboard', value: 'dashboard' },
  { label: 'Bot', value: 'bot' },
];

/**
 * Live preview of the Profile UI extension being edited: runs the unsaved
 * editor code in a sandbox and shows any of its views with its console output.
 */
const ProfileUiPreviewTab: FC<{ preview: PreviewProps }> = ({ preview }) => {
  const { codeRef, macroInfo, nonce } = preview;
  const { token } = theme.useToken();
  const profileKey = useSettingsStore(selectActiveServerId) ?? '';
  const alts = useSettingsStore(selectAlts);
  const bots = useSettingsStore(selectActiveBots);
  const [surface, setSurface] = useState<UiSurface>('player');
  const [username, setUsername] = useState(alts[0]?.username ?? 'Notch');
  const [draft, setDraft] = useState(username);
  const [botId, setBotId] = useState<number>();
  const [logs, setLogs] = useState<UiLogMessage[]>([]);
  const bot = bots.find((candidate) => candidate.botId === botId) ?? bots[0];

  const source = useMemo<UiPreviewSource>(
    () => ({
      code: codeRef.current ?? '',
      language: macroInfo.language === 'ts' ? 'ts' : 'js',
      pluginId: macroInfo.pluginId,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nonce, macroInfo.language, macroInfo.pluginId],
  );
  useEffect(() => setLogs([]), [source, surface]);

  const props = useMemo(() => {
    if (surface === 'player') return { username };
    if (surface === 'bot') return bot ? { username: bot.username, botId: bot.botId } : undefined;
    return {};
  }, [surface, username, bot]);

  const logColor: Record<UiLogMessage['level'], string> = {
    log: token.colorText,
    info: token.colorText,
    warn: token.colorWarning,
    error: token.colorError,
  };

  return (
    <Flex vertical gap={token.marginSM} style={{ height: '100%' }}>
      <Flex gap={token.marginXS} wrap align="center">
        <Segmented size="small" value={surface} onChange={setSurface} options={SURFACES} />
        {surface === 'player' && (
          <AutoComplete
            size="small"
            value={draft}
            options={alts.map((alt) => ({ value: alt.username }))}
            onChange={setDraft}
            onSelect={setUsername}
            onBlur={() => draft && setUsername(draft)}
            onKeyDown={(event) => event.key === 'Enter' && draft && setUsername(draft)}
            style={{ minWidth: 160 }}
          />
        )}
        {surface === 'bot' && bots.length > 0 && (
          <Select
            size="small"
            value={bot?.botId}
            onChange={setBotId}
            options={bots.map((candidate) => ({ value: candidate.botId, label: candidate.username }))}
            style={{ minWidth: 160 }}
          />
        )}
      </Flex>

      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        {props ? (
          <ExtensionSurface
            profileKey={profileKey}
            surface={surface}
            props={props}
            preview={source}
            onLog={(entry) => setLogs((previous) => [...previous.slice(-199), entry])}
          />
        ) : null}
      </div>

      {logs.length > 0 && (
        <div
          style={{
            flexShrink: 0,
            maxHeight: 160,
            overflow: 'auto',
            borderRadius: token.borderRadius,
            border: `1px solid ${token.colorBorderSecondary}`,
            background: token.colorFillQuaternary,
            padding: token.paddingXS,
            fontFamily: token.fontFamilyCode,
            fontSize: token.fontSizeSM,
            whiteSpace: 'pre-wrap',
          }}
        >
          {logs.map((entry, index) => (
            <div key={index} style={{ color: logColor[entry.level] }}>
              {entry.text}
            </div>
          ))}
        </div>
      )}
    </Flex>
  );
};

export default ProfileUiPreviewTab;
