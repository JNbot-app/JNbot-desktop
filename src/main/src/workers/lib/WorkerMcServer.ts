import type {
  IMcServer,
  McServerEventName,
  McServerEventPayloads,
} from '../../../../common/minecraftServers';
import { defineMcServerMethods } from '../../../../common/mcServerMethods';
import { HandleRegistry, type WorkerChannel } from './WorkerChannel';

// Typed methods are added to the prototype below; the interface declares them.
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
class WorkerMcServer {
  private static readonly registry = new HandleRegistry<WorkerMcServer>(
    'MC_SERVER_EVENT',
    'serverId',
    (id, channel) => new WorkerMcServer(id, channel),
    (server, name, data) => {
      for (const handler of server.handlers.get(name as McServerEventName) ?? [])
        handler(data);
    },
  );

  /** The handle of `serverId`, shared by every caller on this channel. */
  static get(channel: WorkerChannel, serverId: string): WorkerMcServer {
    return WorkerMcServer.registry.get(channel, serverId);
  }

  private readonly handlers = new Map<
    McServerEventName,
    Set<(data: any) => void>
  >();

  private constructor(
    readonly id: string,
    private readonly channel: WorkerChannel,
  ) {}

  request<T = unknown>(method: string, params?: unknown): Promise<T> {
    return this.channel.sendAsync('MC_SERVER_REQUEST', {
      serverId: this.id,
      method,
      params,
    });
  }

  async on<E extends McServerEventName>(
    event: E,
    handler: (data: McServerEventPayloads[E]) => void,
  ): Promise<() => void> {
    let handlers = this.handlers.get(event);
    const first = !handlers?.size;
    if (!handlers) {
      handlers = new Set();
      this.handlers.set(event, handlers);
    }
    handlers.add(handler);
    if (first)
      this.channel.send('SUBSCRIBE_MC_SERVER_EVENT', {
        serverId: this.id,
        event,
      });
    return async () => {
      const current = this.handlers.get(event);
      current?.delete(handler);
      if (current?.size) return;
      this.handlers.delete(event);
      this.channel.send('UNSUBSCRIBE_MC_SERVER_EVENT', {
        serverId: this.id,
        event,
      });
    };
  }
}

interface WorkerMcServer extends IMcServer {}
defineMcServerMethods(WorkerMcServer);

export default WorkerMcServer;
