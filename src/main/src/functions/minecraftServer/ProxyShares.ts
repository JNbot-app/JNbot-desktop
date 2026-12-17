/**
 * P2P tunnels of shared proxy sessions. The host tunnels a share's guests to
 * the proxy worker's guest port; a guest gets a local port for Minecraft.
 * Each share has its own room and key, and both sides end it on expiry.
 */
import type {
  JoinedProxyShare,
  ProxyShareAccess,
} from '../../../../common/proxyShare';
import {
  MinecraftTunnelClient,
  MinecraftTunnelHost,
  freePort,
} from './MinecraftTunnel';
import {
  decodeProxyShareInvite,
  encodeProxyShareInvite,
  randomSecret,
  roomIdFromHostKey,
} from './invite';

export interface HostProxyShare {
  shareId: string;
  /** The proxy worker's guest port for this share. */
  port: number;
  account: string;
  version: string;
  access: ProxyShareAccess;
  expiresAt: number;
}

type Entry = { stop: () => void; timer: NodeJS.Timeout };

class ProxyShares {
  #hosted = new Map<string, Entry>();
  #joined = new Map<string, Entry & { share: JoinedProxyShare }>();

  /** Start the tunnel of a share and return its invite link. */
  async host({
    shareId,
    port,
    account,
    version,
    access,
    expiresAt,
  }: HostProxyShare): Promise<string> {
    const hostKey = randomSecret();
    const accessKey = randomSecret();
    const tunnel = new MinecraftTunnelHost(
      roomIdFromHostKey(hostKey),
      hostKey,
      accessKey,
      port,
    );
    try {
      await tunnel.start();
    } catch (error) {
      tunnel.stop();
      throw error;
    }
    this.#hosted.set(
      shareId,
      this.#entry(this.#hosted, shareId, () => tunnel.stop(), expiresAt),
    );
    return encodeProxyShareInvite({
      v: 1,
      r: tunnel.roomId,
      k: accessKey,
      a: account,
      m: version,
      p: access,
      x: expiresAt,
    });
  }

  unhost(shareId: string): void {
    this.#end(this.#hosted, shareId);
  }

  async join(link: string): Promise<JoinedProxyShare> {
    const invite = decodeProxyShareInvite(link);
    const existing = this.#joined.get(invite.r);
    if (existing) return existing.share;
    const port = await freePort();
    const client = new MinecraftTunnelClient(invite.r, invite.k, port);
    await client.startLocalProxy();
    const share: JoinedProxyShare = {
      id: invite.r,
      account: invite.a,
      version: invite.m,
      access: invite.p,
      expiresAt: invite.x,
      port,
    };
    const entry = this.#entry(
      this.#joined,
      share.id,
      () => void client.stop(),
      share.expiresAt,
    );
    this.#joined.set(share.id, { ...entry, share });
    return share;
  }

  /** Shares this app joined that have not ended. */
  joined(): JoinedProxyShare[] {
    return [...this.#joined.values()].map((entry) => entry.share);
  }

  leave(id: string): void {
    this.#end(this.#joined, id);
  }

  #entry(
    map: Map<string, Entry>,
    id: string,
    stop: () => void,
    expiresAt: number,
  ): Entry {
    const timer = setTimeout(
      () => this.#end(map, id),
      Math.max(0, expiresAt - Date.now()),
    );
    timer.unref();
    return { stop, timer };
  }

  #end(map: Map<string, Entry>, id: string): void {
    const entry = map.get(id);
    if (!entry) return;
    map.delete(id);
    clearTimeout(entry.timer);
    entry.stop();
  }
}

export const proxyShares = new ProxyShares();
