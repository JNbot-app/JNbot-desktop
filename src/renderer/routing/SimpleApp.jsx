import { Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, Outlet } from 'react-router-dom';
import SimpleShell from '../components/simple/SimpleShell';
import SimpleBots from '../components/simple/SimpleBots';
import SimpleAccounts from '../components/simple/SimpleAccounts';
import SimplePlugins from '../components/simple/SimplePlugins';
import lazyPage, { preloadPages } from './lazyPage';
import { CodeEditor, MacroSidebarWrapper } from './editorPages';

// Simple mode's own pages are small and ship in this chunk, so switching tabs never flashes a loader.
const McLauncher = lazyPage(() => import('../pages/McLauncher'));
const SimpleMarketplace = lazyPage(() => import('../components/simple/SimpleMarketplace'));
const AutomationEditor = lazyPage(() => import('../pages/AutomationEditor'), { preload: false });
const ExtensionPage = lazyPage(() => import('../pages/ExtensionPage'), { preload: false });

const Shell = () => {
  useEffect(() => preloadPages(), []);
  return (
    <SimpleShell>
      {/* The world behind the page stays up while a page loads. */}
      <Suspense fallback={null}>
        <Outlet />
      </Suspense>
    </SimpleShell>
  );
};

/** Simple mode: only its own shell and the pages its tabs reach, so the full app never loads. */
const SimpleApp = () => (
  <Routes>
    <Route element={<Shell />}>
      <Route path="/" element={<SimpleBots />} />
      <Route path="/alts" element={<SimpleAccounts />} />
      <Route path="/plugins" element={<SimplePlugins />} />
      <Route path="/launcher" element={<McLauncher ownScene={false} />} />
      <Route path="/marketplace" element={<SimpleMarketplace />} />
      <Route path="/macros/:id" element={<MacroSidebarWrapper />} />
      <Route path="/code/:id" element={<CodeEditor />} />
      <Route path="/recordings/:id" element={<AutomationEditor />} />
      <Route path="/ext/:pluginId" element={<ExtensionPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Route>
  </Routes>
);

export default SimpleApp;
