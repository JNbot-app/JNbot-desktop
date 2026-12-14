import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { useSettingsStore, selectActiveServerId } from 'renderer/redux/settings';
import type { PreviewProps } from './panelTabs/ProfileUiPreviewTab';

export type PanelState = {
  active: boolean;
  tab: string;
  data?: unknown;
};

/**
 * Error a script raised against one of its settings (`script.optionError(...)`).
 * Stored keyed by `pluginId -> field -> message`.
 */
export type OptionErrorMap = Record<string, Record<string, string>>;

/** Tabs a page (an editor) adds to the side panel while it is open. */
export type PageTabs = {
  extraTabs?: Array<{ key: string; label: ReactNode; content: ReactNode }>;
  /** Profile-UI preview, shown as the `preview` tab. */
  preview?: PreviewProps;
};

export type PanelActionsType = {
  setPanel: React.Dispatch<React.SetStateAction<PanelState>>;
  setPageTabs: (tabs: PageTabs | null) => void;
  setOptionError: (pluginId: string, field: string, message: string) => void;
  clearOptionError: (pluginId: string, field?: string) => void;
};

export type PanelContextType = PanelActionsType & {
  panel: PanelState;
  pageTabs: PageTabs | null;
  optionErrors: OptionErrorMap;
};

export const PanelContext = createContext<PanelContextType | undefined>(
  undefined,
);

const PanelActionsContext = createContext<PanelActionsType | undefined>(
  undefined,
);

export const usePanelContext = (): PanelContextType => {
  const context = useContext(PanelContext);
  if (!context) {
    throw new Error('usePanelContext must be used within Sidebar');
  }
  return context;
};

/** Stable side-panel setters that do not re-render callers when the panel changes. */
export const usePanelActions = (): PanelActionsType => {
  const context = useContext(PanelActionsContext);
  if (!context) {
    throw new Error('usePanelActions must be used within Sidebar');
  }
  return context;
};

const SidePanelContextProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [panel, setPanel] = useState<PanelState>({
    active: false,
    tab: 'logs',
  });
  const [optionErrors, setOptionErrors] = useState<OptionErrorMap>({});
  const [pageTabs, setPageTabs] = useState<PageTabs | null>(null);

  // The panel's contents (selected bot, inventory, plugin data, ...) are
  // per-profile, so they go stale when the user switches profile. Rather than
  // re-wiring every tab to react to the swap, just close the panel on switch.
  const activeServer = useSettingsStore(selectActiveServerId);
  const prevServer = useRef(activeServer);
  useEffect(() => {
    if (prevServer.current !== activeServer) {
      prevServer.current = activeServer;
      setPanel((p) => (p.active ? { ...p, active: false } : p));
    }
  }, [activeServer]);

  const setOptionError = useCallback(
    (pluginId: string, field: string, message: string) => {
      setOptionErrors((prev) => ({
        ...prev,
        [pluginId]: { ...(prev[pluginId] ?? {}), [field]: message },
      }));
    },
    [],
  );

  const clearOptionError = useCallback(
    (pluginId: string, field?: string) => {
      setOptionErrors((prev) => {
        if (!prev[pluginId]) return prev;
        if (!field) {
          const { [pluginId]: _omit, ...rest } = prev;
          return rest;
        }
        const next = { ...prev[pluginId] };
        delete next[field];
        if (Object.keys(next).length === 0) {
          const { [pluginId]: _omit, ...rest } = prev;
          return rest;
        }
        return { ...prev, [pluginId]: next };
      });
    },
    [],
  );

  const actions = useMemo(
    () => ({ setPanel, setPageTabs, setOptionError, clearOptionError }),
    [setOptionError, clearOptionError],
  );

  const value = useMemo(
    () => ({ ...actions, panel, pageTabs, optionErrors }),
    [actions, panel, pageTabs, optionErrors],
  );

  return (
    <PanelActionsContext.Provider value={actions}>
      <PanelContext.Provider value={value}>
        {children}
      </PanelContext.Provider>
    </PanelActionsContext.Provider>
  );
};

/**
 * Adds `tabs` to the side panel while the calling page is mounted. Pass a
 * memoized value. On leaving, a panel showing one of these tabs closes.
 */
export const usePageTabs = (tabs: PageTabs) => {
  const { setPanel, setPageTabs } = usePanelActions();
  const keys = useRef<string[]>([]);
  keys.current = [...(tabs.extraTabs ?? []).map((tab) => tab.key), ...(tabs.preview ? ['preview'] : [])];

  useEffect(() => setPageTabs(tabs), [tabs, setPageTabs]);
  useEffect(
    () => () => {
      setPageTabs(null);
      setPanel((p) => (keys.current.includes(p.tab) ? { active: false, tab: 'logs' } : p));
    },
    [setPageTabs, setPanel],
  );
};

export default SidePanelContextProvider;
