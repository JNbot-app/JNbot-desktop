import {
  UI_EXT_HOST_EVENT,
  UI_EXT_LOG_EVENT,
  UI_EXT_RENDER_EVENT,
  type UiHostRequest,
  type UiLogMessage,
  type UiMountRequest,
  type UiMountResult,
  type UiRenderMessage,
} from 'common/uiExtension';

export interface MountListener {
  render: (message: UiRenderMessage) => void;
  host: (request: UiHostRequest) => void;
  log?: (message: UiLogMessage) => void;
}

const listeners = new Map<string, MountListener>();
let attached = false;

/** One subscription per event for every mounted view, dispatched by mount id. */
function attach() {
  if (attached) return;
  attached = true;
  const { messenger } = window;
  messenger.sub(UI_EXT_RENDER_EVENT, messenger.address, (data) => {
    const message = data as UiRenderMessage;
    const listener = listeners.get(message.mountId);
    // A view that is gone (e.g. after a reload): tell the backend to drop it.
    if (listener) listener.render(message);
    else void window.ipcRenderer.get('UI_EXT_UNMOUNT', { mountId: message.mountId }).catch(() => undefined);
  });
  messenger.sub(UI_EXT_HOST_EVENT, messenger.address, (data) => {
    const request = data as UiHostRequest;
    listeners.get(request.mountId)?.host(request);
  });
  messenger.sub(UI_EXT_LOG_EVENT, messenger.address, (data) => {
    const message = data as UiLogMessage;
    listeners.get(message.mountId)?.log?.(message);
  });
}

/** Mount a view; returns the mount result and a function that unmounts it. */
export function mountSurface(
  request: UiMountRequest,
  listener: MountListener,
): { result: Promise<UiMountResult>; unmount: () => void } {
  attach();
  listeners.set(request.mountId, listener);
  const result = window.ipcRenderer
    .get<UiMountResult>('UI_EXT_MOUNT', request)
    .catch((error: unknown) => ({
      ok: false as const,
      reason: 'error' as const,
      error: error instanceof Error ? error.message : String(error),
    }));
  return {
    result,
    unmount: () => {
      listeners.delete(request.mountId);
      void window.ipcRenderer.get('UI_EXT_UNMOUNT', { mountId: request.mountId }).catch(() => undefined);
    },
  };
}

export function sendEvent(mountId: string, handler: string, args: unknown[]) {
  return window.ipcRenderer
    .get<{ error?: string }>('UI_EXT_EVENT', { mountId, handler, args })
    .catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
}
