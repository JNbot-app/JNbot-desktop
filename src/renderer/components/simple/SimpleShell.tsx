import React, { lazy, Suspense, useMemo, useState } from 'react';
import { ConfigProvider, Flex, Grid, theme } from 'antd';
import { SettingOutlined, TeamOutlined } from '@ant-design/icons';
import { LuBot, LuGamepad2 } from 'react-icons/lu';
import { MdOutlineExtension } from 'react-icons/md';
import { useLocation, useNavigate } from 'react-router-dom';
import { useLauncherSettings } from '../../hooks/useLauncherSettings';
import { useLaunchStore } from '../../hooks/launchStore';
import { useSettingsStore } from '../../redux/settings';
import ServerChip from './ServerChip';
import ModeSwitch from '../general/ModeSwitch';
import PanelSheet from './PanelSheet';
import LivingWorld from './world/LivingWorld';
import { Press, SheetHost, glass, simpleVars } from './ui';

const SimpleSettings = lazy(() => import('./SimpleSettings'));

const TABS = [
  { path: '/', label: 'Bots', icon: <LuBot /> },
  { path: '/launcher', label: 'Play', icon: <LuGamepad2 /> },
  { path: '/alts', label: 'Accounts', icon: <TeamOutlined /> },
  { path: '/plugins', label: 'Plugins', icon: <MdOutlineExtension /> },
];

/** Editors fill the window on their own ground. */
const OWN_GROUND = /^\/(code\/|macros\/|recordings\/)/;

/** Simple mode: one world behind every page, four big tabs, and sheets instead of panels. */
const SimpleShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { token } = theme.useToken();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const compact = Grid.useBreakpoint().lg === false;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sheetHost, setSheetHost] = useState<HTMLDivElement | null>(null);
  const { launcher, installation, update } = useLauncherSettings();
  const launching = useLaunchStore((s) => s.state.kind === 'preparing' || s.state.kind === 'downloading' || s.state.kind === 'starting');
  const reduceMotion = useSettingsStore((s) => s.appSettings?.reduceMotion === true);
  // Placeholders read at full secondary strength on simple mode's darker fields.
  const fields = useMemo(() => ({ token: { colorTextPlaceholder: token.colorTextSecondary } }), [token.colorTextSecondary]);

  const platform = (window as any).platform as NodeJS.Platform | undefined;
  const ownGround = OWN_GROUND.test(pathname);
  // On the world the bar's controls get a frosted backing, so they read on light and dark skies alike.
  const pill = ownGround ? undefined : glass(token);
  const clearWorld = pathname === '/' || pathname === '/launcher';

  return (
    <ConfigProvider theme={fields}>
    <SheetHost.Provider value={sheetHost}>
    <Flex
      ref={setSheetHost}
      vertical
      className={reduceMotion ? 'sp-calm' : undefined}
      style={{ position: 'relative', height: '100vh', overflow: 'hidden', background: token.colorBgLayout, ...simpleVars(token) }}
    >
      {!ownGround && (
        <>
          <LivingWorld
            version={installation.version}
            animated={clearWorld && !reduceMotion}
            clear={clearWorld}
            bots={pathname === '/'}
            player={pathname === '/launcher' ? { username: launcher.username, launching, onPick: (username) => update({ username }) } : undefined}
          />
          {/* The world stays clear on Bots and Play, and steps back behind lists. */}
          {!clearWorld && <div aria-hidden style={{ position: 'absolute', inset: 0, background: `${token.colorBgLayout}d9` }} />}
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
        {/* Only the controls stop the bar from dragging the window; the space around them drags it. */}
        <div style={{ width: compact ? 56 : 220, flexShrink: 0, overflow: 'hidden' }}>
          <div style={{ display: 'inline-flex', maxWidth: '100%', padding: 3, borderRadius: 18, ...pill }}>
            <ServerChip compact={compact} />
          </div>
        </div>
        <Flex justify="center" style={{ flex: 1, minWidth: 0 }}>
        <Flex component="nav" gap={token.marginXXS} style={{ minWidth: 0, padding: 3, borderRadius: 18, ...pill }}>
          {TABS.map((tab) => {
            const active = tab.path === pathname || (tab.path === '/plugins' && pathname === '/marketplace');
            return (
              <Press
                key={tab.path}
                className="no-drag"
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
        </Flex>
        <Flex justify="flex-end" style={{ width: compact ? 56 : 220, flexShrink: 0 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: token.marginXXS, padding: 3, paddingInlineStart: compact ? 3 : token.paddingXS, borderRadius: 18, ...pill }}>
            {!compact && <ModeSwitch size="middle" iconOnly />}
            <Press className="no-drag" tone="ghost" size={44} icon={<SettingOutlined />} aria-label="Settings" onClick={() => setSettingsOpen(true)} />
          </div>
        </Flex>
      </Flex>

      <main style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden' }}>
        {children}
        <PanelSheet />
        {settingsOpen && (
          <Suspense fallback={null}>
            <SimpleSettings open onClose={() => setSettingsOpen(false)} />
          </Suspense>
        )}
      </main>
    </Flex>
    </SheetHost.Provider>
    </ConfigProvider>
  );
};

export default SimpleShell;
