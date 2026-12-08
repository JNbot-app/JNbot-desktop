import type { IMcServer } from './minecraftServers';

type McServerMethod = Exclude<keyof IMcServer, 'id' | 'request' | 'on'>;
type Handle = Pick<IMcServer, 'request'>;

const none = () => undefined;

/** Each typed server method: its mod request and how its arguments become the params. */
export const MC_SERVER_METHODS: Record<
  McServerMethod,
  readonly [rpc: string, params: (...args: any[]) => unknown]
> = {
  getStatus: ['server.status', none],
  executeCommand: ['server.command.execute', (command: string) => ({ command })],
  broadcast: ['server.message.broadcast', (message: string) => ({ message })],
  getPlayers: ['server.players.list', none],
  getPlayer: ['server.players.get', (player: string) => ({ player })],
  sendMessage: ['server.players.message', (player: string, message: string) => ({ player, message })],
  kickPlayer: ['server.players.kick', (player: string, reason?: string) => ({ player, reason })],
  getWorlds: ['server.worlds.list', none],
  getWorldInfo: ['server.worlds.get', (dimension?: string) => ({ dimension })],
  apiList: ['server.api.list', none],
  apiVersion: ['server.api.version', none],
  apiCapabilities: ['server.api.capabilities', none],
};

/** Gives a handle class every typed server method, each sent through its `request()`. */
export function defineMcServerMethods(handle: { prototype: Handle }): void {
  for (const [method, [rpc, params]] of Object.entries(MC_SERVER_METHODS))
    Object.defineProperty(handle.prototype, method, {
      value(this: Handle, ...args: unknown[]) {
        return this.request(rpc, params(...args));
      },
    });
}
