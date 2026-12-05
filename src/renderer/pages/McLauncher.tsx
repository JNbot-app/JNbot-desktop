import React, { useMemo } from 'react';
import { Flex, Grid, Typography, theme } from 'antd';
import InstallationRail from '../components/mcLauncher/InstallationRail';
import AccountButton from '../components/mcLauncher/AccountButton';
import AltShowcase from '../components/mcLauncher/AltShowcase';
import ServerButton from '../components/mcLauncher/ServerButton';
import PlayButton from '../components/mcLauncher/PlayButton';
import InstallationDock from '../components/mcLauncher/InstallationDock';
import RunningClients from '../components/mcLauncher/RunningClients';
import ModsPanel from '../components/mcLauncher/ModsPanel';
import InstallationPanel from '../components/mcLauncher/InstallationPanel';
import VersionScene from '../components/mcLauncher/VersionScene';
import TargetPicker from '../components/mcLauncher/TargetPicker';
import { useLauncherSettings } from '../hooks/useLauncherSettings';
import { usePageTabs, usePanelContext } from '../components/other/botSideBar/SidePanelContextProvider';

const MODS_TAB = 'launcher-mods';
const INSTALLATION_TAB = 'launcher-installation';

const McLauncher: React.FC<{ ownScene?: boolean }> = ({ ownScene = true }) => {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const { setPanel } = usePanelContext();
  const { launcher, installation, update, addInstallation } = useLauncherSettings();
  // The skin needs room beside the controls; narrow windows get the compact picker.
  const wide = !!screens.lg;
  const roomy = !!screens.md;

  usePageTabs(
    useMemo(
      () => ({
        extraTabs: [
          { key: MODS_TAB, label: 'Mods', content: <ModsPanel /> },
          { key: INSTALLATION_TAB, label: 'Installation', content: <InstallationPanel /> },
        ],
      }),
      [],
    ),
  );
  const openTab = (tab: string) => setPanel({ active: true, tab });
  const pickAlt = (username: string) => update({ username });

  const bg = token.colorBgLayout;

  return (
    // Without its own scene the page lies over simple mode's world, which shows you as a figure you can click.
    <Flex data-world-through style={{ position: 'relative', height: '100%', overflow: 'hidden', background: ownScene ? token.colorBgLayout : undefined }}>
      {ownScene && (
        <>
          <VersionScene version={installation.version} animated fade />
          {/* Darkens the world just where text and the skin sit, so both stay readable. */}
          <div
            aria-hidden
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              background: `linear-gradient(90deg, ${bg}b3 0%, ${bg}66 30%, ${bg}00 60%)`,
            }}
          />
        </>
      )}
      <InstallationRail
        installations={launcher.installations}
        selected={installation.id}
        onSelect={(selected) => update({ selected })}
        onAdd={() => {
          addInstallation();
          openTab(INSTALLATION_TAB);
        }}
      />

      <Flex
        data-world-through
        vertical
        gap={token.marginLG}
        style={{
          position: 'relative',
          flex: 1,
          minWidth: 0,
          padding: roomy
            ? `${token.paddingLG}px ${token.paddingXL}px ${token.paddingXL + token.paddingSM}px`
            : `${token.padding}px ${token.paddingMD}px`,
        }}
      >
        <Flex data-world-through justify="space-between" align="center" gap={token.margin} style={{ minHeight: 40 }}>
          <RunningClients />
          {!wide && (
            <div style={{ marginInlineStart: 'auto' }}>
              <AccountButton size="middle" username={launcher.username} onSelect={pickAlt} />
            </div>
          )}
        </Flex>

        <Flex data-world-through flex={1} align="flex-end" justify="space-between" gap={token.marginXL} style={{ minHeight: 0 }}>
          <Flex vertical gap={token.marginLG} style={{ minWidth: 0 }}>
            <Flex vertical gap={token.marginSM}>
              <Typography.Title
                level={1}
                ellipsis
                style={{
                  margin: 0,
                  fontSize: roomy ? 56 : 36,
                  lineHeight: 1.1,
                  letterSpacing: -1,
                  textShadow: `0 2px 24px ${bg}, 0 1px 2px ${bg}`,
                }}
              >
                {installation.name}
              </Typography.Title>
              <TargetPicker installation={installation} />
            </Flex>
            <Flex gap={token.marginSM} wrap align="center">
              <PlayButton installationId={installation.id} username={launcher.username} />
              <ServerButton value={launcher.server} onChange={(server) => update({ server })} />
              <InstallationDock
                installation={installation}
                onOpenMods={() => openTab(MODS_TAB)}
                onOpenSettings={() => openTab(INSTALLATION_TAB)}
              />
            </Flex>
          </Flex>

          {wide && ownScene && (
            <AltShowcase
              username={launcher.username}
              onSelect={pickAlt}
              height={screens.xl ? 280 : 220}
            />
          )}
        </Flex>
      </Flex>
    </Flex>
  );
};

export default McLauncher;
