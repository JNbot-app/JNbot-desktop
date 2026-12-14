import { Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, Outlet } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import AppTutorial from '../components/tutorials/AppTurorial';
import GettingStartedChecklist from '../components/intro/GettingStartedChecklist';
import AutomationSessionStrip from '../components/automations/AutomationSessionStrip';
import Dashboard from '../pages/Dashboard';
import lazyPage, { preloadPages } from './lazyPage';
import RouteLoading from './RouteLoading';
import { CodeEditor, MacroSidebarWrapper } from './editorPages';

const Alts = lazyPage(() => import('../pages/Alts'));
const Bot = lazyPage(() => import('../pages/Bot'));
const Macros = lazyPage(() => import('../pages/Macros'));
const Discord = lazyPage(() => import('../pages/Discord'));
const Connections = lazyPage(() => import('../pages/Connections'));
const JNbotProxy = lazyPage(() => import('../pages/JNbotProxy'));
const Recording = lazyPage(() => import('../pages/Recording'), { preload: false });
const McLauncher = lazyPage(() => import('../pages/McLauncher'));
const McServer = lazyPage(() => import('renderer/pages/McServer'));
const McServerDetail = lazyPage(() => import('renderer/pages/McServerDetail'));
const AutomationEditor = lazyPage(() => import('../pages/AutomationEditor'), { preload: false });
const AIControl = lazyPage(() => import('../pages/AIControl'));
const Triggers = lazyPage(() => import('../pages/Triggers'));
const Marketplace = lazyPage(() => import('../pages/Marketplace'));
const Builder = lazyPage(() => import('../pages/Builder'), { preload: false });
const ExtensionPage = lazyPage(() => import('../pages/ExtensionPage'), { preload: false });

const Shell = () => {
  useEffect(() => preloadPages(), []);
  return (
    <div style={{ width: '100vw', overflow: 'hidden' }}>
      <Sidebar>
        <Suspense fallback={<RouteLoading />}>
          <Outlet />
        </Suspense>
      </Sidebar>
      {!window.web && <GettingStartedChecklist />}
    </div>
  );
};

/** The full app: its shell, pages and the helpers only they use. */
const AdvancedApp = () => (
  <>
    <AppTutorial />
    <AutomationSessionStrip />
    <Routes>
      <Route element={<Shell />}>
        <Route path="/macros/:id" element={<MacroSidebarWrapper />} />
        <Route path="/code/:id" element={<CodeEditor />} />
        <Route path="/" element={<Dashboard />} />
        <Route path="/alts" element={<Alts />} />
        <Route path="/settings" element={<Dashboard />} />
        <Route path="/profiles" element={window.web ? <Navigate to="/" replace /> : <Dashboard />} />
        <Route path="/bot" element={<Bot />} />
        <Route path="/plugins" element={<Macros />} />
        <Route path="/triggers" element={<Triggers />} />
        <Route path="/marketplace" element={<Marketplace />} />
        <Route path="/recordings/:id" element={<AutomationEditor />} />
        <Route path="/launcher" element={<McLauncher />} />
        <Route path="/discord" element={<Discord />} />
        <Route path="/jnbotserver" element={window.web ? <Navigate to="/" replace /> : <Connections />} />
        <Route path="/jnbotproxy" element={<JNbotProxy />} />
        <Route path="/mcp" element={<AIControl />} />
        <Route path="/jnbotproxy/recordings/:id" element={<Recording />} />
        <Route path="/mc-server" element={<McServer />} />
        <Route path="/builder" element={<Builder />} />
        <Route path="/mc-server/:serverId" element={<McServerDetail />} />
        <Route path="/ext/:pluginId" element={<ExtensionPage />} />
      </Route>
    </Routes>
  </>
);

export default AdvancedApp;
