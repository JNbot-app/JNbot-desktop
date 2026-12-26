import {
  HashRouter,
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  Outlet,
  useNavigate,
  useLocation,
} from 'react-router-dom';
import Prompt from '../components/other/Prompt';
import Popup from '../components/other/Popup';
import SystemNotifications from '../components/other/SystemNotifications';
import MicrosoftLoginListener from '../components/other/MicrosoftLoginListener';
import Loader from '../components/other/Loader';
import DialogAPI from '../components/other/dialogs/DialogAPI';
import { AppProvider } from '../redux/appContext';
import AltUpdateRequests from '../components/other/AltUpdateRequests';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Spin, Typography } from 'antd';
import { LoadingOutlined } from '@ant-design/icons';
import SidePanelContextProvider from 'renderer/components/other/botSideBar/SidePanelContextProvider';
import OptionErrorListener from 'renderer/components/other/OptionErrorListener';
import ShareLinkListener from 'renderer/components/share/ShareLinkListener';
import ProxyShareJoin from 'renderer/components/proxy/ProxyShareJoin';
import ShareModal from 'renderer/components/share/ShareModal';
import {
  useSettingsStore,
  selectReady,
  selectInstalledServerIds,
} from '../redux/settings';
import lazyPage from './lazyPage';

const Intro = lazyPage(() => import('../pages/Intro'), { preload: false });
const ProfileWizard = lazyPage(() => import('../pages/ProfileWizard'), { preload: false });
const SelectServerPage = lazyPage(() => import('../pages/SelectServerPage'), { preload: false });
// Each mode is its own chunk, so simple mode never loads the full app's pages and shell.
const AdvancedApp = lazyPage(() => import('./AdvancedApp'), { preload: false });
const SimpleApp = lazyPage(() => import('./SimpleApp'), { preload: false });

const Loading = () => (
  <div
    style={{
      display: 'flex',
      width: '100%',
      height: '100vh',
      alignItems: 'center',
      justifyContent: 'center',
    }}
  >
    <Spin indicator={<LoadingOutlined style={{ fontSize: 48 }} spin />} />
  </div>
);

/** Remembered on this device so the right mode starts loading before settings arrive. */
const SIMPLE_MODE_KEY = 'simpleMode';
const selectSimpleMode = (s) => s.appSettings?.simpleMode === true;

/** A browser connected to someone's JNbot (not one running its own backend). */
const isRemoteClient = window.web && !window.localBackend;

const MainRouterContent = () => {
  const ready = useSettingsStore(selectReady);
  const hasServers = useSettingsStore(
    (s) => selectInstalledServerIds(s).length > 0,
  );
  const hasSelection = useSettingsStore((s) => !!s.selectedProfileKey);
  const storedSimple = useSettingsStore(selectSimpleMode);
  const simpleMode = ready
    ? storedSimple
    : window.localStorage.getItem(SIMPLE_MODE_KEY) === '1';

  // Fetch the mode's chunk while the settings are still loading.
  useEffect(() => {
    (simpleMode ? SimpleApp : AdvancedApp).preload();
  }, [simpleMode]);

  useEffect(() => {
    if (ready) window.localStorage.setItem(SIMPLE_MODE_KEY, storedSimple ? '1' : '0');
  }, [ready, storedSimple]);

  // Wait for the active server + install list before deciding, so we don't
  // flash the picker during the initial load.
  if (!ready) return <Loading />;

  // Everything under here needs a usable server. With none installed, send the
  // user to the intro to pick or create one — they can't use the app without a profile.
  if (!hasServers) {
    if (isRemoteClient) {
      return (
        <div style={{ display: 'flex', width: '100%', height: '100vh', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
          <div>
            <Typography.Title level={2}>No profile access</Typography.Title>
            <Typography.Text type="secondary">This access link has not been granted any active JNbot profiles.</Typography.Text>
          </div>
        </div>
      );
    }
    return <Navigate to="/intro" replace />;
  }

  // Nothing loads without a selected profile, so ask for one first.
  if (!hasSelection && !isRemoteClient) return <Navigate to="/select-server" replace />;

  return (
    <Suspense fallback={<Loading />}>
      {simpleMode ? <SimpleApp /> : <AdvancedApp />}
    </Suspense>
  );
};

const MoveableNavBar = () => {
  return (
    <div
      style={{
        width: '100%',
        height: '3rem',
        zIndex: 1000,
      }}
      className="drag-region"
    >
      <Suspense fallback={<Loading />}>
        <Outlet />
      </Suspense>
    </div>
  );
};

const AppRoutes = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [redirecting, setRedirecting] = useState(false);
  const pendingRedirectRef = useRef(null);

  const redirectTarget = useMemo(() => {
    const searchSources = [location.search, window.location?.search]
      .filter(Boolean)
      .map((search) => search ?? '');

    for (const search of searchSources) {
      const params = new URLSearchParams(search);
      if (!params.has('redirect')) continue;
      const raw = params.get('redirect');
      if (!raw) continue;
      const decoded = decodeURIComponent(raw);
      if (decoded && decoded.startsWith('/')) {
        return decoded;
      }
    }

    return null;
  }, [location.search]);

  const shouldRedirect = Boolean(
    redirectTarget && redirectTarget !== location.pathname,
  );

  useEffect(() => {
    if (shouldRedirect && redirectTarget) {
      if (pendingRedirectRef.current === redirectTarget) return;

      pendingRedirectRef.current = redirectTarget;
      setRedirecting(true);
      navigate(redirectTarget, { replace: true });
      return;
    }

    if (redirecting) {
      setRedirecting(false);
    }
    pendingRedirectRef.current = null;
  }, [
    navigate,
    redirectTarget,
    redirecting,
    shouldRedirect,
    location.pathname,
  ]);

  useEffect(() => {
    return window.ipcRenderer.on('APP_NAVIGATE', (payload) => {
      const target = typeof payload === 'string' ? payload : payload?.path;
      if (typeof target === 'string' && target.startsWith('/')) {
        navigate(target);
      }
    });
  }, [navigate]);

  if (redirecting) {
    return (
      <div
        style={{
          display: 'flex',
          width: '100%',
          height: '100vh',
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <Typography.Text strong>Loading...</Typography.Text>
      </div>
    );
  }
  return (
    <SidePanelContextProvider>
      <AppProvider>
        <AltUpdateRequests />
        <Popup />
        <SystemNotifications />
        <MicrosoftLoginListener />
        <Prompt />
        <Loader />
        <DialogAPI />
        <OptionErrorListener />
        <ShareLinkListener />
        <ProxyShareJoin />
        <ShareModal />

        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/intro" element={<Intro />} />
            <Route element={<MoveableNavBar />}>
              <Route path="/select-server" element={<SelectServerPage />} />
              <Route path="/profiles/new" element={window.web ? <Navigate to="/" replace /> : <ProfileWizard />} />
              <Route path="/profiles/:id/edit" element={window.web ? <Navigate to="/" replace /> : <ProfileWizard />} />
            </Route>

            <Route path="/*" element={<MainRouterContent />} />
          </Routes>
        </Suspense>
      </AppProvider>
    </SidePanelContextProvider>
  );
};

const Router = () => {
  if (window.web) {
    return (
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    );
  } else {
    return (
      <HashRouter>
        <AppRoutes />
      </HashRouter>
    );
  }
};

export default Router;
