import WorkerMcClient from '../../src/main/src/workers/lib/WorkerMcClient';
import WorkerMcServer from '../../src/main/src/workers/lib/WorkerMcServer';
import McServer from '../../src/main/src/functions/minecraftServer/McServer';
import type { WorkerChannel } from '../../src/main/src/workers/lib/WorkerChannel';
import { isMcClientEventName } from '../../src/common/mcClientEvents';

/** In-memory worker channel that records what handles send. */
class FakeChannel implements WorkerChannel {
  readonly sent: [string, unknown][] = [];
  readonly sendAsync = jest.fn(async (..._args: [string, unknown?]) => undefined as any);
  private readonly listeners = new Map<string, Set<(data: unknown) => unknown>>();

  send(event: string, payload?: unknown) {
    this.sent.push([event, payload]);
  }

  onMessage(event: string, handler: (data: unknown) => unknown) {
    const set = this.listeners.get(event) ?? new Set();
    set.add(handler);
    this.listeners.set(event, set);
    return () => void set.delete(handler);
  }

  emit(event: string, payload: unknown) {
    this.listeners.get(event)?.forEach((handler) => handler(payload));
  }

  listenerCount(event: string) {
    return this.listeners.get(event)?.size ?? 0;
  }
}

describe('WorkerMcClient', () => {
  it('shares one handle per client and listens on the channel once', () => {
    const channel = new FakeChannel();
    const a = WorkerMcClient.get(channel, 'client-a');
    expect(WorkerMcClient.get(channel, 'client-a')).toBe(a);
    expect(WorkerMcClient.get(channel, 'client-b')).not.toBe(a);
    expect(channel.listenerCount('MC_CLIENT_EVENT')).toBe(1);
  });

  it('keeps handles of different channels apart', () => {
    const first = new FakeChannel();
    const second = new FakeChannel();
    expect(WorkerMcClient.get(first, 'c')).not.toBe(WorkerMcClient.get(second, 'c'));
  });

  it('subscribes on the first handler and unsubscribes after the last', async () => {
    const channel = new FakeChannel();
    const client = WorkerMcClient.get(channel, 'c');
    const offA = await client.on('chat', jest.fn());
    const offB = await WorkerMcClient.get(channel, 'c').on('chat', jest.fn());

    expect(channel.sent).toEqual([['SUBSCRIBE_MC_EVENT', { clientId: 'c', event: 'mc.chat' }]]);
    await offA();
    expect(channel.sent).toHaveLength(1);
    await offB();
    expect(channel.sent[1]).toEqual(['UNSUBSCRIBE_MC_EVENT', { clientId: 'c', event: 'mc.chat' }]);
  });

  it('routes events to the matching client only', async () => {
    const channel = new FakeChannel();
    const onA = jest.fn();
    const onB = jest.fn();
    await WorkerMcClient.get(channel, 'a').on('chat', onA);
    await WorkerMcClient.get(channel, 'b').on('chat', onB);

    channel.emit('MC_CLIENT_EVENT', { clientId: 'a', name: 'mc.chat', data: { text: 'hi' } });
    expect(onA).toHaveBeenCalledWith({ text: 'hi' });
    expect(onB).not.toHaveBeenCalled();
  });

  it('ignores malformed and unknown events, and survives throwing handlers', async () => {
    const channel = new FakeChannel();
    const handler = jest.fn(() => {
      throw new Error('boom');
    });
    const other = jest.fn();
    const client = WorkerMcClient.get(channel, 'a');
    await client.on('chat', handler);
    await client.on('chat', other);

    channel.emit('MC_CLIENT_EVENT', null);
    channel.emit('MC_CLIENT_EVENT', { clientId: 1, name: 'mc.chat' });
    channel.emit('MC_CLIENT_EVENT', { clientId: 'a', name: 'mc.unknown' });
    expect(handler).not.toHaveBeenCalled();

    channel.emit('MC_CLIENT_EVENT', { clientId: 'a', name: 'mc.chat', data: 1 });
    expect(other).toHaveBeenCalledWith(1);
  });

  it('rejects unknown event names', async () => {
    const client = WorkerMcClient.get(new FakeChannel(), 'a');
    await expect(client.on('nope' as any, jest.fn())).rejects.toThrow('Unknown event name');
  });
});

describe('WorkerMcServer', () => {
  it('shares one handle per server and forwards method calls', async () => {
    const channel = new FakeChannel();
    const server = WorkerMcServer.get(channel, 'srv');
    expect(WorkerMcServer.get(channel, 'srv')).toBe(server);

    await server.apiCapabilities();
    await server.kickPlayer('Steve', 'afk');
    expect(channel.sendAsync.mock.calls).toEqual([
      ['MC_SERVER_REQUEST', { serverId: 'srv', method: 'server.api.capabilities', params: undefined }],
      ['MC_SERVER_REQUEST', { serverId: 'srv', method: 'server.players.kick', params: { player: 'Steve', reason: 'afk' } }],
    ]);
  });

  it('main handle sends typed methods as bridge requests', async () => {
    const bridge = { request: jest.fn(async () => 'ok') };
    await expect(new McServer(bridge as any, 'srv').getPlayer('Steve')).resolves.toBe('ok');
    expect(bridge.request).toHaveBeenCalledWith('srv', 'server.players.get', { player: 'Steve' });
  });

  it('subscribes once per event and routes events by server id', async () => {
    const channel = new FakeChannel();
    const handler = jest.fn();
    const off = await WorkerMcServer.get(channel, 'srv').on('player.joined' as any, handler);
    await WorkerMcServer.get(channel, 'srv').on('player.joined' as any, jest.fn());
    expect(channel.sent).toEqual([
      ['SUBSCRIBE_MC_SERVER_EVENT', { serverId: 'srv', event: 'player.joined' }],
    ]);

    channel.emit('MC_SERVER_EVENT', { serverId: 'other', name: 'player.joined', data: 1 });
    channel.emit('MC_SERVER_EVENT', { serverId: 'srv', name: 'player.joined', data: 2 });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(2);

    await off();
    expect(channel.sent).toHaveLength(1);
  });
});

describe('isMcClientEventName', () => {
  it('accepts only known event names', () => {
    expect(isMcClientEventName('mc.chat')).toBe(true);
    expect(isMcClientEventName('mc.nope')).toBe(false);
    expect(isMcClientEventName(42)).toBe(false);
  });
});
