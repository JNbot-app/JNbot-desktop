import type { NotificationInstance } from 'antd/es/notification/interface';
import type {
  Address,
  EndpointTransport,
  ProfilePublication,
} from '../../../common/messaging';
import {
  BACKEND,
  Messenger,
  workerBotAddress,
  workerScriptAddress,
} from '../../../common/messaging';
import { PROFILE_ACTIONS } from '../../../common/profileActions';
import { llmRequestOptions } from '../../../common/llm';

export function reportRemoteError(error: unknown): void {
  const detail = {
    code:
      error && typeof error === 'object' && 'code' in error
        ? String(error.code)
        : 'REMOTE_ERROR',
    message: error instanceof Error ? error.message : String(error),
  };
  window.dispatchEvent(new CustomEvent('jnbot:remote-error', { detail }));
}

/**
 * The renderer's `window.ipcRenderer` for a backend reached over messenger
 * frames (a peer over WebRTC, or the in-browser backend worker). Subclasses
 * provide the transport and call `attach` once the backend assigned an address.
 */
export default class MessengerSocket {
  protected messenger?: Messenger;
  /** The latest bootstrap, for UI that mounts after it arrived. */
  public bootstrap?: unknown;
  protected snackbar?: NotificationInstance;
  protected setUIStatus?: (state: string) => void;
  private watchedProfileId?: number;
  private readonly profileListeners = new Map<string, Set<(...args: any[]) => void>>();

  protected attach(address: Address, transport: EndpointTransport) {
    const messenger = new Messenger(address, transport);
    this.messenger = messenger;
    let disposeWatchedProfile: (() => void) | undefined;
    const bridge: Window['messenger'] = {
      address,
      send: (event, id, data) => messenger.send(event, id, data),
      sendAsync: (event, id, data) => messenger.sendAsync(event, id, data),
      request: (event, id, data) => messenger.request(event, id, data),
      pub: (event, id, data) => messenger.pub(event, id, data),
      sub: (event, id, handler) => messenger.sub(event, id, handler),
      sendToBackend: (event, data) => messenger.send(event, BACKEND, data),
      sendToScript: (profileId, scriptId, event, data) =>
        messenger.send(event, workerScriptAddress(profileId, scriptId), data),
      sendToBot: (profileId, scriptId, botId, event, data) =>
        messenger.send(event, workerBotAddress(profileId, scriptId, botId), data),
      action: (event, data) => {
        void messenger
          .request('client:action', BACKEND, { event, data })
          .catch(reportRemoteError);
      },
      get: (event, data) =>
        messenger.request('client:action', BACKEND, { event, data }, llmRequestOptions(event)),
      watchProfile: async (profileKey, handler) => {
        disposeWatchedProfile?.();
        disposeWatchedProfile = undefined;
        const enabled = await messenger.request<{
          profileId: number;
          profileKey: string;
        }>('profile:enable', BACKEND, { profileKey });
        const dispose = messenger.subscribeProfile(enabled.profileId, (data) => {
          const publication = data as ProfilePublication;
          handler(publication);
          for (const callback of this.profileListeners.get(publication.event) ?? [])
            callback(publication.data);
        });
        const snapshot = await messenger.request('profile:snapshot', BACKEND, {
          profileId: enabled.profileId,
        });
        disposeWatchedProfile = dispose;
        this.watchedProfileId = enabled.profileId;
        return snapshot;
      },
      profileAction: (profileId, event, data) => {
        void messenger
          .request('client:profile-action', BACKEND, { profileId, event, data })
          .catch(reportRemoteError);
      },
      profileRequest: <T = unknown>(profileId: number, event: string, data?: unknown) =>
        messenger.request<T>(
          'client:profile-action',
          BACKEND,
          { profileId, event, data },
          llmRequestOptions(event),
        ),
    };
    messenger.sub('remote:bootstrap', address, (data) => {
      this.bootstrap = data;
      window.dispatchEvent(new CustomEvent('jnbot:remote-bootstrap', { detail: data }));
    });
    messenger.sub('permissions:updated', address, () => {
      window.dispatchEvent(new Event('jnbot:permissions-updated'));
    });
    messenger.sub('remote:stats', address, (data) => {
      window.dispatchEvent(new CustomEvent('jnbot:remote-stats', { detail: data }));
    });
    // The peer bundle and Electron preload contribute separate Window
    // declarations; the bridge has the same runtime shape in both contexts.
    (window as any).messenger = bridge;
  }

  /** Legacy ipcRenderer events arrive as publications of the watched profile. */
  public on(event: string, callback: (...args: any[]) => void): Function {
    const callbacks = this.profileListeners.get(event) ?? new Set();
    callbacks.add(callback);
    this.profileListeners.set(event, callbacks);
    return () => this.removeListener(event, callback);
  }

  public once(event: string, callback: (...args: any[]) => void): Function {
    const wrapped = (...args: any[]) => {
      this.removeListener(event, wrapped);
      callback(...args);
    };
    return this.on(event, wrapped);
  }

  public send(event: string, data: any) {
    void this.request('client:send', { channel: event, data }).catch(reportRemoteError);
  }

  public action(action: string, data?: any) {
    const request = PROFILE_ACTIONS.has(action)
      ? this.profileRequest(action, data)
      : this.request('client:action', { event: action, data });
    void request.catch(reportRemoteError);
  }

  async get(event: string, data?: any) {
    if (PROFILE_ACTIONS.has(event)) return this.profileRequest(event, data);
    return this.request('client:action', { event, data }, llmRequestOptions(event));
  }

  async invoke(event: string, data?: any, ...rest: any[]) {
    return this.request(
      'client:invoke',
      rest.length ? { channel: event, data, args: [data, ...rest] } : { channel: event, data },
    );
  }

  /** For a local backend whose app-wide events reach this socket (the web version). */
  protected emitLocal(event: string, data: unknown) {
    for (const callback of this.profileListeners.get(event) ?? []) callback(data);
  }

  removeAllListeners(event: string) {
    this.profileListeners.delete(event);
  }

  removeListener(event: string, callback: (...args: any[]) => void) {
    this.profileListeners.get(event)?.delete(callback);
  }

  setSnackbar(snackbar: NotificationInstance) {
    this.snackbar = snackbar;
  }

  setLoadingScreen(setLoadingScreen: (state: string) => void) {
    this.setUIStatus = setLoadingScreen;
  }

  private profileRequest(event: string, data: unknown) {
    if (!this.watchedProfileId) return Promise.reject(new Error('No profile is selected.'));
    return this.request(
      'client:profile-action',
      { profileId: this.watchedProfileId, event, data },
      llmRequestOptions(event),
    );
  }

  private request<T = any>(event: string, data: unknown, options?: ReturnType<typeof llmRequestOptions>) {
    if (!this.messenger) return Promise.reject(new Error('Not connected to JNbot.'));
    return this.messenger.request<T>(event, BACKEND, data, options);
  }
}
