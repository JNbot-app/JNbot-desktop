import './styles.css';

import { useEffect, useState } from 'react';
import App_ from './App2';
import { AppProvider } from './providers/AppProvider';
import AppApiProvider from './providers/AppApiProvider';
import ThemeProvider from './extra/components/AntTheme';

if (window.web === undefined) {
  window.web = !window.ipcRenderer;
}

const needsWebTransport = () => window.web && !window.ipcRenderer;

const shouldUseP2pTransport = () =>
  Boolean(
    window.desktopRemote ||
      window.location.host.endsWith('.netlify.app') ||
      window.location.href.includes('p2p=true'),
  );

const App = () => {
  const [transportReady, setTransportReady] = useState(() => !needsWebTransport());

  useEffect(() => {
    if (!needsWebTransport()) return;
    let cancelled = false;
    const init = async () => {
      if (shouldUseP2pTransport()) {
        window.peering = true;
        const { default: PeerSocket } = await import('./extra/peer2peer/PeerSocket');
        if (!cancelled && !window.ipcRenderer) {
          window.ipcRenderer = new PeerSocket() as unknown as typeof window.ipcRenderer;
        }
      } else {
        window.peering = false;
        const { default: Socket } = await import('./extra/peer2peer/Socket');
        if (!cancelled && !window.ipcRenderer) {
          window.ipcRenderer = new Socket() as unknown as typeof window.ipcRenderer;
        }
      }
      if (!cancelled) setTransportReady(true);
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AppProvider>
      <ThemeProvider>
        <AppApiProvider>{transportReady ? <App_ /> : null}</AppApiProvider>
      </ThemeProvider>
    </AppProvider>
  );
};

export default App;
