import { handle } from '../ipcHandle';
import type { StorageMode, StorageModeService, StorageStatus } from './StorageModeService';

/** What differs between the desktop and the web version. */
export interface StorageHandlersHost {
  service: () => StorageModeService;
  /** Overrides the service's own startup state (the desktop tracks it itself). */
  startup?: () => Pick<StorageStatus, 'startupState' | 'startupError'>;
  openLogin: (url: string) => unknown;
  /** Stop running scripts and close Settings before the store switches. */
  closeSession: () => void;
  /** Start JNbot again; `storage:select` schedules it after replying. */
  relaunch: () => void;
}

/** The `storage:*` channels behind Settings → Backup and the intro's Dropbox import. */
export function registerStorageHandlers(host: StorageHandlersHost): void {
  const service = host.service;
  handle('storage:status', async () => {
    try {
      return { ...(await service().status()), ...host.startup?.() };
    } catch (error) {
      return {
        mode: service().mode(),
        connected: false,
        startupState: 'error',
        startupError: error instanceof Error ? error.message : 'Dropbox credentials are unavailable.',
      };
    }
  });
  handle('storage:begin-login', () => service().beginLogin());
  handle('storage:complete-login', (_event, code: string, verifier: string) =>
    service().completeLogin(code, verifier));
  handle('storage:open-login', (_event, url: string) => {
    const target = new URL(url);
    if (target.origin !== 'https://www.dropbox.com' || target.pathname !== '/oauth2/authorize')
      throw new Error('Invalid Dropbox authorization URL.');
    return host.openLogin(url);
  });
  handle('storage:select', async (_event, mode: StorageMode, accountId?: string) => {
    if (mode !== 'local' && mode !== 'dropbox') throw new Error('Invalid storage mode.');
    const flushed = await service().flush();
    if (mode === 'dropbox') await service().select(mode, accountId);
    host.closeSession();
    const closed = await service().close();
    if (mode === 'local') await service().select(mode);
    setTimeout(host.relaunch, 1500);
    return { save: flushed?.lastError ? flushed : closed };
  });
  handle('storage:disconnect', async (_event, accountId?: string) => {
    await service().disconnect(accountId);
  });
  handle('storage:transfer', async (_event, accountId?: string) => {
    const flushed = await service().flush();
    if (flushed?.lastError) throw new Error(flushed.lastError);
    return service().transfer(accountId);
  });
  handle('storage:flush', () => service().flush());
  handle('storage:retry', () => host.relaunch());
}
