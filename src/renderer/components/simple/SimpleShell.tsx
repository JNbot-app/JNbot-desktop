import React, { lazy, Suspense, useMemo, useState } from 'react';
import { ConfigProvider, Flex, Grid, theme } from 'antd';
import { SettingOutlined, TeamOutlined } from '@ant-design/icons';
import { LuBot, LuGamepad2 } from 'react-icons/lu';
import { MdOutlineExtension } from 'react-icons/md';
import { useLocation, useNavigate } from 'react-router-dom';
import VersionScene from '../mcLauncher/VersionScene';
import { useLauncherSettings } from '../../hooks/useLauncherSettings';
import { useSettingsStore } from '../../redux/settings';
import ServerChip from './ServerChip';
import PanelSheet from './PanelSheet';
import { Press, simpleVars } from './ui';

const SimpleSettings = lazy(() => import('./SimpleSettings'));

const TABS = [
  { path: '/', label: 'Bots', icon: <LuBot /> },
  { path: '/launcher', label: 'Play', icon: <LuGamepad2 /> },
  { path: '/alts', label: 'Accounts', icon: <TeamOutlined /> },
  { path: '/plugins', label: 'Plugins', icon: <MdOutlineExtension /> },
];

/** Editors fill the window on their own ground; the launcher draws its own world. */
const OWN_GROUND = /^\/(code\/|macros\/|recordings\/|launcher$)/;

/** Simple mode: one world behind every page, four big tabs, and sheets instead of panels. */
const SimpleShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { token } = theme.useToken();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const compact = Grid.useBreakpoint().lg === false;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { installation } = useLauncherSettings();
  const reduceMotion = useSettingsStore((s) => s.appSettings?.reduceMotion === true);
  // Placeholders read at full secondary strength on simple mode's darker fields.
  const fields = useMemo(() => ({ token: { colorTextPlaceholder: token.colorTextSecondary } }), [token.colorTextSecondary]);

  const platform = (window as any).platform as NodeJS.Platform | undefined;
  const ownGround = OWN_GROUND.test(pathname);
  const home = pathname === '/';

  return (
    <ConfigProvider theme={fields}>
    <Flex
      vertical
      className={reduceMotion ? 'sp-calm' : undefined}
      style={{ position: 'relative', height: '100vh', overflow: 'hidden', background: token.colorBgLayout, ...simpleVars(token) }}
    >
      {!ownGround && (
        <>
          <VersionScene version={installation.version} animated={home && !reduceMotion} fade={home} />
          {/* The world stays clear on Bots and steps back behind lists. */}
          {!home && <div aria-hidden style={{ position: 'absolute', inset: 0, background: `${token.colorBgLayout}d9` }} />}
        </>
      )}

      <Flex
        component="header"
        className="drag-region"
        align="center"
        gap={token.marginSM}
        style={{
          position: 'relative',
          zIndex: 2,
          flexShrink: 0,
          height: 64,
          padding: `0 ${platform === 'win32' ? 144 : token.paddingSM}px 0 ${platform === 'darwin' ? 88 : token.paddingSM}px`,
          background: ownGround ? token.colorBgLayout : undefined,
        }}
      >
        <div className="no-drag" style={{ width: compact ? 56 : 220, flexShrink: 0, overflow: 'hidden' }}>
          <ServerChip />
        </div>
        <Flex component="nav" className="no-drag" justify="center" gap={token.marginXS} style={{ flex: 1, minWidth: 0 }}>
          {TABS.map((tab) => {
            const active = tab.path === pathname;
            return (
              <Press
                key={tab.path}
                size={44}
                tone={active ? 'primary' : 'ghost'}
                icon={tab.icon}
                aria-current={active ? 'page' : undefined}
                aria-label={tab.label}
                onClick={() => navigate(tab.path)}
                style={active ? undefined : { color: token.colorTextSecondary }}
              >
                {!compact && tab.label}
              </Press>
            );
          })}
        </Flex>
        <Flex className="no-drag" justify="flex-end" style={{ width: compact ? 56 : 220, flexShrink: 0 }}>
          <Press tone="ghost" size={44} icon={<SettingOutlined />} aria-label="Settings" onClick={() => setSettingsOpen(true)} />
        </Flex>
      </Flex>

      <main style={{ position: 'relative', zIndex: 1, flex: 1, minHeight: 0, overflow: 'hidden' }}>
        {children}
        <PanelSheet />
        {settingsOpen && (
          <Suspense fallback={null}>
            <SimpleSettings open onClose={() => setSettingsOpen(false)} />
          </Suspense>
        )}
      </main>
    </Flex>
    </ConfigProvider>
  );
};

export default SimpleShell;
