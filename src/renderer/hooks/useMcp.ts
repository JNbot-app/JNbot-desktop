import { create } from 'zustand';
import type { McpActivitySnapshot } from '../../common/mcp';

type McpState = { snapshot: McpActivitySnapshot; loaded: boolean };

const emptySnapshot: McpActivitySnapshot = {
  status: { enabled: false, mode: 'off', connectedClients: 0 },
  clients: [],
  approvals: [],
  audit: [],
};

const useMcpStore = create<McpState>(() => ({ snapshot: emptySnapshot, loaded: false }));

const set = (snapshot: McpActivitySnapshot) => useMcpStore.setState({ snapshot, loaded: true });

/** Fetches the latest snapshot; rejects when this device may not manage AI access. */
export const refreshMcp = () =>
  window.ipcRenderer.get<McpActivitySnapshot>('MCP_STATUS').then(set);

let subscribed = false;
function subscribe() {
  if (subscribed || !window.ipcRenderer) return;
  subscribed = true;
  window.ipcRenderer.on('MCP_ACTIVITY', set);
  refreshMcp().catch(() => useMcpStore.setState({ loaded: true }));
}

/** Live AI access (MCP) state: server status, connected clients, approvals and history. */
export default function useMcp(): McpState {
  subscribe();
  return useMcpStore();
}
