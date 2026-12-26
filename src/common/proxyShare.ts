import type { ProxyInfo } from './types/proxyApi';

/** What a guest may do: `watch` spectates, `play` takes control when they join. */
export type ProxyShareAccess = 'watch' | 'play';

export const PROXY_SHARE_MINUTES = [30, 120, 1440] as const;
export type ProxyShareMinutes = (typeof PROXY_SHARE_MINUTES)[number];

/** Share links are deep links: clicking one opens JNbot, pasting one into JNbot works too. */
export const PROXY_SHARE_INVITE_PREFIX = 'jnbot://session/';

/** Encoded in a share link. Room id and tunnel key of one share, plus what to show the guest. */
export interface ProxyShareInvite {
  v: 1;
  r: string;
  k: string;
  /** Account and version of the shared session. */
  a: string;
  m: string;
  p: ProxyShareAccess;
  /** Expiry, ms since epoch. */
  x: number;
}

export interface ProxyShareInfo {
  id: string;
  sessionId: string;
  access: ProxyShareAccess;
  expiresAt: number;
  /** The guest the invite was used by; nobody else can use it afterwards. */
  guest?: string;
}

/** `PROXY:INFO` of the JNbot proxy script. */
export type JNbotProxyInfo = ProxyInfo & { shares: ProxyShareInfo[] };

/** A share this app joined as a guest. */
export interface JoinedProxyShare {
  id: string;
  account: string;
  version: string;
  access: ProxyShareAccess;
  expiresAt: number;
  /** Connect Minecraft to 127.0.0.1 on this port. */
  port: number;
}
