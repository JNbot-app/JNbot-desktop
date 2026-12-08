import type { FC, ReactNode } from 'react';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Empty, Skeleton, Typography } from 'antd';
import type {
  UiHostRequest,
  UiLogMessage,
  UiNode,
  UiPreviewSource,
  UiSurface,
} from 'common/uiExtension';
import { AppApiContext } from 'renderer/providers/AppApiProvider';
import { usePanelContext } from '../other/botSideBar/SidePanelContextProvider';
import { ACCOUNT_PROFILE_TAB } from '../other/botSideBar/accountProfile/accountProfileTab';
import { EXTENSION_OPTIONS_TAB } from '../other/botSideBar/panelTabs';
import { mountSurface, sendEvent } from './extensionClient';
import { renderCache } from './renderCache';
import { NodeView, UiViewContext, type UiViewContextValue } from './UiView';

type State =
  | { status: 'loading' }
  | { status: 'none' }
  | { status: 'error'; error: string }
  | { status: 'ready'; tree: UiNode | null };

export interface ExtensionSurfaceProps {
  profileKey: string;
  /** The extension to show; leave out for a preview. */
  pluginId?: string;
  surface: UiSurface;
  /** Passed to the extension's view; a change remounts it. */
  props?: Record<string, unknown>;
  /** Render unsaved code instead of the profile's extension. */
  preview?: UiPreviewSource;
  /** Shown when the extension is not (or no longer) on the profile. */
  fallback?: ReactNode;
  onLog?: (message: UiLogMessage) => void;
}

/** Shows one view of a Profile UI extension and relays its events. */
const ExtensionSurface: FC<ExtensionSurfaceProps> = ({
  profileKey,
  pluginId,
  surface,
  props,
  preview,
  fallback = null,
  onLog,
}) => {
  const propsKey = JSON.stringify(props ?? {});
  const cacheKey = preview ? '' : `${profileKey}\0${pluginId}\0${surface}\0${propsKey}`;
  const cachedState = (): State => {
    const tree = cacheKey ? renderCache.get(cacheKey) : undefined;
    return tree === undefined ? { status: 'loading' } : { status: 'ready', tree };
  };
  const [state, setState] = useState<State>(cachedState);
  const [attempt, setAttempt] = useState(0);
  const [mountId, setMountId] = useState('');
  // Events wait for the mount, as a remembered tree is shown before it.
  const mounted = useRef<Promise<unknown>>(Promise.resolve());
  const { setPanel } = usePanelContext();
  const { message } = useContext(AppApiContext);

  const openPlayer = (username: string) =>
    setPanel({ active: true, tab: ACCOUNT_PROFILE_TAB, data: { username } });
  const openUrl = (url: string) => window.ipcRenderer.action('OPEN_URL', url);

  // Latest callbacks for the long-lived mount listener.
  const host = useRef<(request: UiHostRequest) => void>();
  host.current = (request) => {
    switch (request.action) {
      case 'openPlayer':
        return openPlayer(request.username);
      case 'openOptions':
        return setPanel({ active: true, tab: EXTENSION_OPTIONS_TAB, data: request });
      case 'openUrl':
        return openUrl(request.url);
      case 'copy':
        return void navigator.clipboard.writeText(request.text).then(() => message.success('Copied'));
      case 'notify':
        return void message[request.tone ?? 'info'](request.message);
    }
  };
  const log = useRef(onLog);
  log.current = onLog;

  useEffect(() => {
    if (!profileKey) return undefined;
    const id = crypto.randomUUID();
    let active = true;
    setMountId(id);
    setState(cachedState());
    const { result, unmount } = mountSurface(
      { mountId: id, profileKey, pluginId, surface, props: JSON.parse(propsKey), platform: 'desktop', preview },
      {
        render: (rendered) => {
          if (rendered.error !== undefined) {
            if (cacheKey) renderCache.delete(cacheKey);
            setState({ status: 'error', error: rendered.error });
            return;
          }
          if (cacheKey) renderCache.set(cacheKey, rendered.tree ?? null);
          setState({ status: 'ready', tree: rendered.tree ?? null });
        },
        host: (request) => host.current?.(request),
        log: (entry) => log.current?.(entry),
      },
    );
    mounted.current = result;
    result.then((mount) => {
      if (!active || mount.ok) return;
      if (cacheKey) renderCache.delete(cacheKey);
      setState(mount.reason === 'none' ? { status: 'none' } : { status: 'error', error: mount.error });
    });
    return () => {
      active = false;
      unmount();
    };
    // `preview` is compared by content so a re-created object does not remount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileKey, pluginId, surface, propsKey, preview?.code, preview?.language, preview?.pluginId, attempt]);

  const context = useMemo<UiViewContextValue>(
    () => ({
      emit: (handler, args) =>
        mounted.current.then(() => sendEvent(mountId, handler, args)).then((reply) => reply?.error),
      openPlayer,
      openUrl,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mountId],
  );

  switch (state.status) {
    case 'none':
      return <>{fallback}</>;
    case 'loading':
      return <Skeleton active paragraph={{ rows: 3 }} />;
    case 'error':
      return (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={<Typography.Text type="danger">{state.error}</Typography.Text>}
        >
          <Button size="small" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </Button>
        </Empty>
      );
    case 'ready':
      return (
        <UiViewContext.Provider value={context}>
          <NodeView node={state.tree ?? undefined} />
        </UiViewContext.Provider>
      );
  }
};

export default ExtensionSurface;
