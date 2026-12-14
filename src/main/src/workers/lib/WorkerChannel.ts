/** The part of the worker's messaging that Minecraft client/server handles use. */
export interface WorkerChannel {
  send(event: string, payload?: unknown): void;
  sendAsync<T = unknown>(event: string, payload?: unknown): Promise<T>;
  onMessage(event: string, handler: (data: unknown) => unknown): () => void;
}

/**
 * Keeps one handle per id for each channel, and routes `eventType` messages
 * shaped `{ [idKey]: id, name, data }` to that handle.
 */
export class HandleRegistry<H> {
  private readonly byChannel = new WeakMap<WorkerChannel, Map<string, H>>();

  constructor(
    private readonly eventType: string,
    private readonly idKey: string,
    private readonly create: (id: string, channel: WorkerChannel) => H,
    private readonly dispatch: (handle: H, name: string, data: unknown) => void,
  ) {}

  get(channel: WorkerChannel, id: string): H {
    const handles = this.byChannel.get(channel) ?? this.wire(channel);
    let handle = handles.get(id);
    if (!handle) {
      handle = this.create(id, channel);
      handles.set(id, handle);
    }
    return handle;
  }

  private wire(channel: WorkerChannel): Map<string, H> {
    const handles = new Map<string, H>();
    this.byChannel.set(channel, handles);
    channel.onMessage(this.eventType, (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const event = payload as Record<string, unknown>;
      const id = event[this.idKey];
      if (typeof id !== 'string' || typeof event.name !== 'string') return;
      const handle = handles.get(id);
      if (handle) this.dispatch(handle, event.name, event.data);
    });
    return handles;
  }
}
