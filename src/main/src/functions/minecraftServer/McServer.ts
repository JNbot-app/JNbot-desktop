import type { IMcServer } from '../../../../common/minecraftServers';
import { defineMcServerMethods } from '../../../../common/mcServerMethods';
import type ManagedMinecraftServerBridge from './ManagedMinecraftServerBridge';

/** Main-process handle of a managed server; typed methods come from `MC_SERVER_METHODS`. */
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
class McServer {
  constructor(
    private readonly bridge: ManagedMinecraftServerBridge,
    readonly id: string,
  ) {}

  request<T = unknown>(method: string, params?: unknown): Promise<T> {
    return this.bridge.request<T>(this.id, method, params);
  }

  on(): Promise<() => void> {
    throw new Error('Events are available from JNbot plugin workers only');
  }
}

interface McServer extends IMcServer {}
defineMcServerMethods(McServer);

export default McServer;
