import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Button,
  ConfigProvider,
  Flex,
  Grid,
  Layout,
  Menu,
  type MenuProps,
  theme as antTheme,
} from 'antd';
import {
  HomeOutlined,
  MenuOutlined,
  TeamOutlined,
  DiscordOutlined,
  CloudServerOutlined,
  GlobalOutlined,
  SettingOutlined,
  CloudOutlined,
  ShopOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import {
  LuBot,
  LuCastle,
  LuGamepad2,
  LuPanelLeft,
  LuSparkles,
} from 'react-icons/lu';
import { MdOutlineExtension } from 'react-icons/md';
import { RiRobot2Line } from 'react-icons/ri';
import { TbBrandMinecraft } from 'react-icons/tb';

import { useLocation, useNavigate } from 'react-router-dom';
import {
  type ImperativePanelHandle,
  Panel,
  PanelGroup,
  PanelResizeHandle,
} from 'react-resizable-panels';
import { Themes } from 'common/CommonEnums';
import Nav from './Nav';
import RemoteIndicator from './RemoteIndicator';
import HistoryButtons from './HistoryButtons';
import ServerModeSelector from './ServerModeSelector';
import useApp from '../hooks/useApp';
import Footer from './Footer';
import {
  useSettingsStore,
  selectAppSettings,
  selectCanManageAccess,
  selectCanUseAccounts,
  selectCanUseActiveBots,
  selectCanUseHostTools,
  selectCanUsePlugins,
  selectCanUseScripts,
  updateAppSetting,
} from '../redux/settings';
import PinnedSidePanel from './other/botSideBar/PinnedSidePanel';
import SidePanel from './other/botSideBar/SidePanel';
import { usePanelContext } from './other/botSideBar/SidePanelContextProvider';
import { IoCubeOutline } from 'react-icons/io5';
import { lazy, Suspense } from 'react';
const SettingsModal = lazy(() => import('./settings/SettingsModal'));
import PageBreadCrumbs from './PageBreadcrumbs';
import {
  setActionsSlot,
  setTitleSlot,
  TOP_BAR_GAP,
  TOP_BAR_THEME,
} from './PageHeader';
import { chainIdFromPluginId } from 'common/chains';
import { AnnouncementProvider } from './announcements/AnnouncementProvider';
import { AnnouncementBanner } from './announcements/AnnouncementViews';
import { useSurfaceExtensions } from './uiExtension/useExtensions';

const { Header, Sider, Content } = Layout;

// Side panel open/close animation tuning.
const SIDE_PANEL_SIZE = 35; // default width (% of the split) when expanded
// Matches the macOS traffic light position in main.ts (y: 13 centres them here).
const HEADER_HEIGHT = 40;
// Editors fill the whole surface: no page padding, width cap or footer.
const FULL_BLEED = /^\/(code\/|macros\/|launcher$)/;
const PAGE_WIDTH = {
  maxWidth: 1500,
  width: 'calc(100% - 1rem)',
  margin: '0 auto',
};

export type NavigationKey =
  | 'dashboard'
  | 'alts'
  | 'bot'
  | 'plugins'
  | 'triggers'
  | 'marketplace'
  | 'launcher'
  | 'discord'
  | 'mc-server'
  | 'builder'
  | 'jnbotserver'
  | 'jnbotproxy'
  | 'mcp'
  | 'settings';

type NavigationSection = 'profiles-and-bots' | 'minecraft' | 'developer-tools';

const navigationPaths: Record<NavigationKey, string> = {
  dashboard: '/',
  alts: '/alts',
  bot: '/bot',
  plugins: '/plugins',
  triggers: '/triggers',
  marketplace: '/marketplace',
  launcher: '/launcher',
  discord: '/discord',
  'mc-server': '/mc-server',
  builder: '/builder',
  jnbotserver: '/jnbotserver',
  jnbotproxy: '/jnbotproxy',
  mcp: '/mcp',
  settings: '/settings',
};

const navigationSections: Partial<Record<NavigationKey, NavigationSection>> = {
  alts: 'profiles-and-bots',
  bot: 'profiles-and-bots',
  plugins: 'profiles-and-bots',
  triggers: 'profiles-and-bots',
  launcher: 'minecraft',
  discord: 'developer-tools',
  'mc-server': 'minecraft',
  builder: 'minecraft',
  jnbotserver: 'developer-tools',
  jnbotproxy: 'developer-tools',
  mcp: 'developer-tools',
};

const SidebarContent: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { theme } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const { panel, setPanel } = usePanelContext();
  const appSettings = useSettingsStore(selectAppSettings);
  const canUseAccounts = useSettingsStore(selectCanUseAccounts);
  const canUseActiveBots = useSettingsStore(selectCanUseActiveBots);
  const canUsePlugins = useSettingsStore(selectCanUsePlugins);
  const canUseScripts = useSettingsStore(selectCanUseScripts);
  const canManageAccessPermission = useSettingsStore(selectCanManageAccess);
  const canUseHostToolsPermission = useSettingsStore(selectCanUseHostTools);
  const [isViewportNarrow, setIsViewportNarrow] = useState(false);
  // Phones: the sidebar becomes an overlay and the side panel goes full screen.
  const isMobile = Grid.useBreakpoint().md === false;
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const sidebarCollapsed = appSettings.sidebarCollapsed === true;
  const isSidebarCollapsed =
    !isMobile && (sidebarCollapsed || isViewportNarrow);

  const handleSidebarCollapse = useCallback(
    (collapsed: boolean, type: 'clickTrigger' | 'responsive') => {
      if (type === 'responsive') {
        setIsViewportNarrow(collapsed);
        return;
      }
      if (collapsed === sidebarCollapsed) return;
      updateAppSetting('sidebarCollapsed', collapsed);
    },
    [sidebarCollapsed],
  );

  const reduceMotion = Boolean(appSettings?.reduceMotion);
  const [panelMounted, setPanelMounted] = useState(panel.active);
  const sidePanelRef = useRef<ImperativePanelHandle>(null);
  const showPanel = isMobile ? panel.active : panel.active || panelMounted;
  const handlePanelExited = useCallback(() => setPanelMounted(false), []);

  useEffect(() => {
    if (panel.active) setPanelMounted(true);
  }, [panel.active]);

  // Keep the split panel mounted and collapse/expand it instead of mounting it
  // conditionally: react-resizable-panels assigns flex-grow: 1 to a sole panel,
  // so mounting a second panel with defaultSize={35} yields a 1:35 (~3%/97%)
  // initial split before the group recalculates its layout.
  useLayoutEffect(() => {
    const sidePanel = sidePanelRef.current;
    if (!sidePanel) return;
    if (showPanel) {
      sidePanel.expand();
      if (sidePanel.getSize() <= 1) {
        sidePanel.resize(SIDE_PANEL_SIZE);
      }
    } else {
      sidePanel.collapse();
    }
  }, [showPanel, isMobile]);

  const { token } = antTheme.useToken();
  const {
    borderRadiusLG,
    colorBgContainer,
    colorBorderSecondary,
    colorBgLayout,
    colorBgMask,
    colorFillQuaternary,
    colorFillTertiary,
    colorText,
    fontSizeLG,
    marginXS,
    marginSM,
    padding,
    paddingLG,
    paddingXS,
    sizeLG,
    sizeXL,
    sizeXXL,
  } = token;
  const siderWidth = sizeXXL * 4;
  const collapsedSiderWidth = sizeXL * 2;

  const platform = (window as any).platform as NodeJS.Platform | undefined;
  const isMac = platform === 'darwin';
  const isWin = platform === 'win32';

  const menuTheme: 'light' | 'dark' =
    theme === Themes.LIGHT || theme === Themes.NIGHT ? 'light' : 'dark';
  const [settingsModalState, setSettingsModalState] = useState<{
    open: boolean;
    tab?: string;
  }>({
    open:
      location.pathname === '/settings' || location.pathname === '/profiles',
    tab: location.pathname === '/profiles' ? 'profiles' : undefined,
  });

  const openSettings = useCallback((tab?: string) => {
    setSettingsModalState({ open: true, tab });
  }, []);

  const closeSettings = useCallback(() => {
    setSettingsModalState({ open: false, tab: undefined });
    if (
      location.pathname === '/settings' ||
      location.pathname === '/profiles'
    ) {
      navigate('/', { replace: true });
    }
  }, [location.pathname, navigate]);

  useEffect(() => {
    if (location.pathname === '/settings') {
      setSettingsModalState({
        open: true,
        tab: new URLSearchParams(location.search).get('tab') || 'general',
      });
    } else if (location.pathname === '/profiles') {
      setSettingsModalState({ open: true, tab: 'profiles' });
    }
  }, [location.pathname, location.search]);

  const navName = useMemo(() => {
    const [, first, second] = location.pathname.split('/');
    if (first === 'ext' && second) return `ext:${second}`;
    // Editors belong to the page they were opened from.
    if (first === 'code' || first === 'macros')
      return chainIdFromPluginId(decodeURIComponent(second ?? ''))
        ? 'dashboard'
        : 'plugins';
    return first || 'dashboard';
  }, [location.pathname]);
  const { extensions: pageExtensions } = useSurfaceExtensions('page');

  const activeSection = navigationSections[navName as NavigationKey];
  const [openKeysState, setOpenKeysState] = useState<{
    locationKey: string;
    keys: string[];
  }>({
    locationKey: location.key,
    keys: activeSection ? [activeSection] : [],
  });
  const openKeys = useMemo(
    () =>
      openKeysState.locationKey === location.key
        ? openKeysState.keys
        : activeSection
          ? [activeSection]
          : [],
    [openKeysState, location.key, activeSection],
  );

  const isWeb = window.web;
  const canManageAccess = !isWeb || canManageAccessPermission;
  const canUseHostTools = !isWeb || canUseHostToolsPermission;

  const menuItems = useMemo<MenuProps['items']>(
    () => [
      {
        key: 'dashboard',
        icon: <HomeOutlined style={{ fontSize: fontSizeLG }} />,
        label: 'Dashboard',
        className: 'gkit-collector-tutorial-step-0',
      },
      ...(pageExtensions?.map((ext) => ({
        key: `ext:${ext.pluginId}`,
        icon: <MdOutlineExtension style={{ fontSize: fontSizeLG }} />,
        label: ext.title,
      })) ?? []),
      {
        key: 'profiles-and-bots',
        icon: <LuBot style={{ fontSize: fontSizeLG }} />,
        label: 'Botting',
        className: 'alt-tutorial-step-0',
        children: [
          {
            key: 'alts',
            icon: <TeamOutlined style={{ fontSize: fontSizeLG }} />,
            label: 'Accounts',
            className: 'alt-tutorial-step-1',
            disabled: isWeb && !canUseAccounts,
          },
          {
            key: 'bot',
            icon: <RiRobot2Line style={{ fontSize: fontSizeLG }} />,
            label: 'Bot',
            disabled: isWeb && !canUseActiveBots,
          },
          {
            key: 'plugins',
            icon: <MdOutlineExtension style={{ fontSize: fontSizeLG }} />,
            label: 'Plugins',
            disabled: isWeb && !canUseScripts && !canUsePlugins,
          },
          {
            key: 'triggers',
            icon: <ThunderboltOutlined style={{ fontSize: fontSizeLG }} />,
            label: 'Triggers',
            disabled: isWeb && !canUseScripts,
          },
        ],
      },
      {
        key: 'minecraft',
        icon: <IoCubeOutline style={{ fontSize: fontSizeLG }} />,
        label: 'Minecraft',
        children: [
          {
            key: 'launcher',
            icon: <LuGamepad2 style={{ fontSize: fontSizeLG }} />,
            label: 'Launcher',
            disabled: isWeb && !canUseHostTools,
          },
          {
            key: 'mc-server',
            icon: <TbBrandMinecraft style={{ fontSize: fontSizeLG }} />,
            label: 'MC Server',
            disabled: isWeb && !canUseHostTools,
          },
          {
            key: 'builder',
            icon: <LuCastle style={{ fontSize: fontSizeLG }} />,
            label: 'Builder',
          },
        ],
      },

      {
        key: 'developer-tools',
        icon: <CloudServerOutlined style={{ fontSize: fontSizeLG }} />,
        label: 'Advanced',
        children: [
          {
            key: 'mcp',
            icon: <LuSparkles style={{ fontSize: fontSizeLG }} />,
            label: 'AI Assistant',
            disabled: isWeb && !canManageAccess,
          },
          {
            key: 'jnbotserver',
            icon: <CloudOutlined style={{ fontSize: fontSizeLG }} />,
            label: 'Remote',
            disabled: isWeb && !canManageAccess,
          },
          {
            key: 'discord',
            icon: <DiscordOutlined style={{ fontSize: fontSizeLG }} />,
            label: 'Discord',
          },
          {
            key: 'jnbotproxy',
            icon: <GlobalOutlined style={{ fontSize: fontSizeLG }} />,
            label: 'Proxy',
          },
        ],
      },
      {
        key: 'marketplace',
        icon: <ShopOutlined style={{ fontSize: fontSizeLG }} />,
        label: 'Marketplace',
        disabled: isWeb && !canUsePlugins,
      },
    ],
    [
      fontSizeLG,
      isWeb,
      canManageAccess,
      canUseHostTools,
      canUseAccounts,
      canUseActiveBots,
      canUsePlugins,
      canUseScripts,
      pageExtensions,
    ],
  );

  const bottomMenuItems = useMemo<MenuProps['items']>(
    () => [
      {
        key: 'settings',
        icon: <SettingOutlined style={{ fontSize: fontSizeLG }} />,
        label: 'Settings',
      },
    ],
    [fontSizeLG],
  );

  const handleMenuClick = useCallback<NonNullable<MenuProps['onClick']>>(
    ({ key }) => {
      setMobileNavOpen(false);
      if (key === 'settings') {
        openSettings();
        return;
      }
      if (key.startsWith('ext:')) {
        navigate(`/ext/${key.slice(4)}`);
        return;
      }
      const path = navigationPaths[key as NavigationKey];
      if (path) navigate(path);
    },
    [navigate, openSettings],
  );

  const handleOpenChange = useCallback<NonNullable<MenuProps['onOpenChange']>>(
    (nextOpenKeys) => {
      const latestOpenKey = nextOpenKeys.find((key) => !openKeys.includes(key));
      setOpenKeysState({
        locationKey: location.key,
        keys: latestOpenKey ? [latestOpenKey] : [],
      });
    },
    [location.key, openKeys],
  );

  const toggleSidebar = useCallback(() => {
    if (isMobile) setMobileNavOpen(true);
    else if (isViewportNarrow) setIsViewportNarrow(false);
    else updateAppSetting('sidebarCollapsed', !sidebarCollapsed);
  }, [isMobile, isViewportNarrow, sidebarCollapsed]);

  // Cmd/Ctrl+B toggles the sidebar, like most editors.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== 'b' ||
        !(isMac ? event.metaKey : event.ctrlKey)
      )
        return;
      if (
        event.shiftKey ||
        event.altKey ||
        (event.target as HTMLElement | null)?.isContentEditable
      )
        return;
      event.preventDefault();
      toggleSidebar();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMac, toggleSidebar]);

  // macOS traffic lights sit at x 18 and are ~54px wide.
  const headerPaddingLeft = isMac ? 88 : marginSM;

  const menuThemeConfig = useMemo(
    () => ({
      components: {
        Menu: {
          itemBg: 'transparent',
          subMenuItemBg: 'transparent',
          darkItemBg: 'transparent',
          darkSubMenuItemBg: 'transparent',
          itemHoverBg: colorFillQuaternary,
          darkItemHoverBg: colorFillQuaternary,
          itemActiveBg: colorFillTertiary,
          itemSelectedBg: colorFillTertiary,
          itemSelectedColor: colorText,
          darkItemSelectedBg: colorFillTertiary,
          darkItemSelectedColor: colorText,
          itemHeight: 36,
          itemMarginBlock: 2,
          activeBarBorderWidth: 0,
        },
      },
    }),
    [colorFillQuaternary, colorFillTertiary, colorText],
  );

  // The outer frame is a soft tint of the layout colour; the page sits on a calmer inset surface.
  const frameBackground = `linear-gradient(${colorFillQuaternary}, ${colorFillQuaternary}), ${colorBgLayout}`;

  const pageContent = FULL_BLEED.test(location.pathname) ? (
    <div style={{ height: '100%', overflow: 'hidden' }}>{children}</div>
  ) : (
    <div
      style={{
        height: '100%',
        overflow: 'auto',
        padding: `${padding}px ${isMobile ? 0 : paddingXS}px ${paddingLG}px`,
      }}
    >
      <div style={PAGE_WIDTH}>
        <AnnouncementBanner />
        {children}
      </div>
      <Footer />
    </div>
  );

  return (
    <div
      style={{
        height: '100vh',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        background: frameBackground,
      }}
    >
      <ConfigProvider theme={TOP_BAR_THEME}>
        <Header
          className="drag-region"
          style={{
            flexShrink: 0,
            height: HEADER_HEIGHT,
            lineHeight: 'normal',
            display: 'flex',
            alignItems: 'center',
            gap: marginXS,
            background: 'transparent',
            padding: `0 ${isWin ? 144 : marginSM}px 0 ${headerPaddingLeft}px`,
          }}
        >
          {/* Spans the sidebar so the breadcrumbs line up with the page surface. */}
          <Flex
            className="no-drag"
            align="center"
            gap={TOP_BAR_GAP}
            style={{
              flexShrink: 0,
              minWidth: isMobile
                ? undefined
                : (isSidebarCollapsed ? collapsedSiderWidth : siderWidth) -
                  headerPaddingLeft,
            }}
          >
            <Button
              type="text"
              size="small"
              icon={isMobile ? <MenuOutlined /> : <LuPanelLeft />}
              aria-label="Toggle sidebar"
              onClick={toggleSidebar}
            />
            {!isMobile && <HistoryButtons />}
          </Flex>
          {!isMobile && (
            <>
              <PageBreadCrumbs />
              <div ref={setTitleSlot} style={{ display: 'contents' }} />
            </>
          )}
          {/* Fills the bar (and stays draggable) so the actions sit on the right. */}
          <div style={{ flex: 1 }} />
          <div
            ref={setActionsSlot}
            className="no-drag"
            style={{ display: 'flex', alignItems: 'center', gap: TOP_BAR_GAP }}
          />
          <div className="no-drag" style={{ display: 'flex', alignItems: 'center', gap: TOP_BAR_GAP }}>
            {window.desktopRemote && <RemoteIndicator />}
            <Nav />
          </div>
        </Header>
      </ConfigProvider>
      <Layout style={{ flex: 1, minHeight: 0, background: 'transparent' }}>
        {isMobile && mobileNavOpen && (
          <div
            onClick={() => setMobileNavOpen(false)}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 1000,
              background: colorBgMask,
            }}
          />
        )}
        <Sider
          breakpoint="md"
          collapsible
          collapsed={isMobile ? !mobileNavOpen : isSidebarCollapsed}
          onCollapse={handleSidebarCollapse}
          width={siderWidth}
          collapsedWidth={isMobile ? 0 : collapsedSiderWidth}
          trigger={null}
          style={{
            background: isMobile ? colorBgContainer : 'transparent',
            overflow: 'hidden',
            ...(isMobile && {
              position: 'fixed',
              top: 0,
              bottom: 0,
              left: 0,
              zIndex: 1001,
            }),
          }}
        >
          <div
            style={{
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              paddingTop: isMobile ? marginSM + (isMac ? sizeLG : 0) : marginXS,
            }}
          >
            <div
              className="no-drag"
              style={{
                flexShrink: 0,
                padding: isSidebarCollapsed
                  ? `0 ${(collapsedSiderWidth - 40) / 2}px ${marginSM}px`
                  : `0 ${marginSM}px ${marginSM}px`,
              }}
            >
              <ServerModeSelector
                collapsed={isSidebarCollapsed}
                onOpenSettings={openSettings}
              />
            </div>

            <ConfigProvider theme={menuThemeConfig}>
              <Menu
                theme={menuTheme}
                mode="inline"
                style={{
                  background: 'transparent',
                  border: 'none',
                  flex: 1,
                  minHeight: 0,
                  overflow: 'auto',
                }}
                selectedKeys={settingsModalState.open ? [] : [navName]}
                openKeys={openKeys}
                onOpenChange={handleOpenChange}
                onClick={handleMenuClick}
                items={menuItems}
              />
              <Menu
                theme={menuTheme}
                mode="inline"
                style={{
                  background: 'transparent',
                  border: 'none',
                  flexShrink: 0,
                  paddingBottom: marginXS,
                }}
                selectedKeys={settingsModalState.open ? ['settings'] : []}
                onClick={handleMenuClick}
                items={bottomMenuItems}
              />
            </ConfigProvider>
          </div>
        </Sider>
        <Content
          style={{
            minWidth: 0,
            margin: isMobile
              ? `0 ${marginXS}px ${marginXS}px`
              : `0 ${marginSM}px ${marginSM}px 0`,
            background: colorBgLayout,
            border: `1px solid ${colorBorderSecondary}`,
            borderRadius: borderRadiusLG,
            overflow: 'hidden',
          }}
        >
          {isMobile ? (
            pageContent
          ) : (
            <PanelGroup direction="horizontal" autoSaveId="sidebar-panel-split">
              <Panel
                defaultSize={showPanel ? 100 - SIDE_PANEL_SIZE : 100}
                minSize={30}
                id="sidebar-main-content"
                order={1}
              >
                {pageContent}
              </Panel>
              {showPanel && (
                <PanelResizeHandle
                  style={{ width: 1, background: colorBorderSecondary }}
                />
              )}
              <Panel
                ref={sidePanelRef}
                collapsible
                collapsedSize={0}
                defaultSize={showPanel ? SIDE_PANEL_SIZE : 0}
                minSize={0}
                id="sidebar-side-panel"
                order={2}
              >
                {showPanel && (
                  <PinnedSidePanel
                    active={panel.active}
                    onExited={handlePanelExited}
                    tab={panel.tab}
                    onTabChange={(tab) => setPanel({ ...panel, tab })}
                    onClose={() => setPanel({ ...panel, active: false })}
                    reduceMotion={reduceMotion}
                  />
                )}
              </Panel>
            </PanelGroup>
          )}
          {isMobile && panel.active && (
            <div
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 1000,
                padding: marginXS,
                background: colorBgLayout,
              }}
            >
              <SidePanel
                activeTab={panel.tab}
                onTabChange={(tab) => setPanel({ ...panel, tab })}
                onClose={() => setPanel({ ...panel, active: false })}
              />
            </div>
          )}
        </Content>
      </Layout>
      {settingsModalState.open && (
        <Suspense fallback={null}>
          <SettingsModal
            open
            defaultTab={settingsModalState.tab}
            onClose={closeSettings}
          />
        </Suspense>
      )}
    </div>
  );
};

const Sidebar: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <AnnouncementProvider>
    <SidebarContent>{children}</SidebarContent>
  </AnnouncementProvider>
);

export default Sidebar;
