import type {
  IMcClient,
  McClientEventPayloads,
  WorkerMcClientEventName,
  WorkerMcClientEventPayloads,
} from '../../../../common/types/McClientApi';
import { MC_CLIENT_METHODS, waitFor } from '../../../../common/mcClientMethods';

import { HandleRegistry, type WorkerChannel } from './WorkerChannel';
import { isMcClientEventName, type McClientEventName } from '../../../../common/mcClientEvents';

const translateEvents: Record<WorkerMcClientEventName, McClientEventName> = {
  move: 'mc.position',
  chat: 'mc.chat',
  windowOpen: 'mc.window.open',
  windowClose: 'mc.window.close',
  updateSlot: 'mc.window.items',
  forceMove: 'mc.player.forcedTeleport',
  healthChanged: 'mc.health.changed',
  death: 'mc.death',
  respawn: 'mc.respawn',
  kicked: 'mc.kicked',
  pathArrived: 'mc.pathfinder.arrived',
  pathFailed: 'mc.pathfinder.failed',
  entitySpawned: 'mc.entity.spawned',
  entityDied: 'mc.entity.died',
  entityDespawned: 'mc.entity.despawned',
  playerStateChanged: 'mc.player.stateChanged',
  heldItemChanged: 'mc.player.heldItemChanged',
  effectsChanged: 'mc.player.effectsChanged',
  dimensionChanged: 'mc.dimension.changed',
  blockChanged: 'mc.block.changed',
  uiAction: 'mc.ui.action',
  taskCompleted: 'mc.task.completed',
  taskFailed: 'mc.task.failed',
  input: 'mc.automation.action',
};

/** Worker-side handle of a Minecraft client; calls run on the main process's McClient. */
// Typed methods are added to the prototype below; the interface declares them.
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
class WorkerMcClient {
  private static readonly registry = new HandleRegistry<WorkerMcClient>(
    'MC_CLIENT_EVENT',
    'clientId',
    (id, channel) => new WorkerMcClient(id, channel),
    (client, name, data) => {
      if (isMcClientEventName(name)) client.dispatch(name, data);
    },
  );

  /** The handle of `clientId`, shared by every caller on this channel. */
  static get(channel: WorkerChannel, clientId: string): WorkerMcClient {
    return WorkerMcClient.registry.get(channel, clientId);
  }

  private readonly handlersByEvent = new Map<McClientEventName, Set<(data: any) => void>>();

  private constructor(
    readonly id: string,
    private readonly channel: WorkerChannel,
  ) {}

  private toMcEvent(event: WorkerMcClientEventName): McClientEventName {
    if (event in translateEvents) {
      return translateEvents[event];
    }
    throw new Error(`Unknown event name: ${event}. Choose from: ${Object.keys(translateEvents).join(', ')}`);
  }

  private dispatch(event: McClientEventName, data: unknown): void {
    const handlers = this.handlersByEvent.get(event);
    if (!handlers || handlers.size === 0) return;
    for (const handler of handlers) {
      try {
        handler(data);
      } catch {
        // swallow handler errors to avoid breaking the worker event loop
      }
    }
  }

  async on<E extends WorkerMcClientEventName>(
    event: E,
    handler: (data: WorkerMcClientEventPayloads[E]) => void,
  ): Promise<() => void> {
    const name = this.toMcEvent(event);
    let handlers = this.handlersByEvent.get(name);
    const wasEmpty = !handlers || handlers.size === 0;

    if (!handlers) {
      handlers = new Set();
      this.handlersByEvent.set(name, handlers);
    }

    handlers.add(handler as unknown as (data: McClientEventPayloads[typeof name]) => void);

    if (wasEmpty) {
      this.channel.send('SUBSCRIBE_MC_EVENT', { clientId: this.id, event: name });
    }

    return async () => {
      const set = this.handlersByEvent.get(name);
      if (!set) return;
      set.delete(handler);
      if (set.size > 0) return;
      this.handlersByEvent.delete(name);
      this.channel.send('UNSUBSCRIBE_MC_EVENT', { clientId: this.id, event: name });
    };
  }

  /** Forwards a call to the main process's McClient. */
  call<T = unknown>(method: string, params?: unknown): Promise<T> {
    return this.channel.sendAsync('MC_CLIENT_METHOD', { clientId: this.id, method, params });
  }

  request<T = unknown>(
    methodOrEnvelope: string | { method: string; params?: unknown },
    params?: unknown,
  ): Promise<T> {
    return this.call<T>(
      'request',
      typeof methodOrEnvelope === 'string' ? { method: methodOrEnvelope, params } : methodOrEnvelope,
    );
  }

  waitFor = waitFor;
}

interface WorkerMcClient extends IMcClient {}

for (const method of Object.keys(MC_CLIENT_METHODS))
  Object.defineProperty(WorkerMcClient.prototype, method, {
    value(this: WorkerMcClient, arg?: unknown) {
      return this.call(method, arg);
    },
  });

export default WorkerMcClient;
