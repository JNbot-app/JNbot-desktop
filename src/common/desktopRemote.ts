/**
 * Desktop can control another JNbot over P2P instead of its own backend. The
 * choice lives in localStorage so the preload (which then hides the local IPC
 * bridge) and a relaunch both pick it up. PeerSocket reads the credentials
 * from the same keys the web client uses.
 */
export const DESKTOP_REMOTE_KEY = 'desktopRemote';

/** Stores the access link's credentials and reloads into remote mode. */
export function connectToRemote(link: string) {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    throw new Error('Paste a valid JNbot access link.');
  }
  const room = url.searchParams.get('room');
  const id = url.searchParams.get('id');
  const token = url.searchParams.get('token');
  if (!room || !id || !token) throw new Error('The access link is incomplete.');
  localStorage.setItem('roomId', room);
  localStorage.setItem('deviceToken', id);
  localStorage.setItem('roomPass', token);
  localStorage.setItem(DESKTOP_REMOTE_KEY, '1');
  location.reload();
}

/** Leaves remote mode; the local backend kept running in the meantime. */
export function switchToLocal() {
  localStorage.removeItem(DESKTOP_REMOTE_KEY);
  location.reload();
}
