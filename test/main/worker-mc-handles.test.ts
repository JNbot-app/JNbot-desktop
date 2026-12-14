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
  it('shares one handle per client/channel, refcounts subscriptions, and routes by client id', async () => {
    const channel = new FakeChannel();
    const otherChannel = new FakeChannel();
    const a = WorkerMcClient.get(channel, 'a');
    expect(WorkerMcClient.get(channel, 'a')).toBe(a);
    expect(WorkerMcClient.get(otherChannel, 'a')).not.toBe(a);
    expect(channel.listenerCount('MC_CLIENT_EVENT')).toBe(1);

    const onA = jest.fn();
    const onB = jest.fn();
    const offA1 = await a.on('chat', onA);
    const offA2 = await a.on('chat', jest.fn());
    await WorkerMcClient.get(channel, 'b').on('chat', onB);
    expect(channel.sent).toEqual([
      ['SUBSCRIBE_MC_EVENT', { clientId: 'a', event: 'mc.chat' }],
      ['SUBSCRIBE_MC_EVENT', { clientId: 'b', event: 'mc.chat' }],
    ]);

    channel.emit('MC_CLIENT_EVENT', { clientId: 'a', name: 'mc.chat', data: { text: 'hi' } });
    expect(onA).toHaveBeenCalledWith({ text: 'hi' });
    expect(onB).not.toHaveBeenCalled();

    await offA1();
    expect(channel.sent).toHaveLength(2);
    await offA2();
    expect(channel.sent[2]).toEqual(['UNSUBSCRIBE_MC_EVENT', { clientId: 'a', event: 'mc.chat' }]);
  });

  it('rejects unknown event names, ignores malformed payloads, and isolates throwing handlers', async () => {
    const channel = new FakeChannel();
    const client = WorkerMcClient.get(channel, 'a');
    await expect(client.on('nope' as any, jest.fn())).rejects.toThrow('Unknown event name');
    expect(isMcClientEventName('mc.chat')).toBe(true);
    expect(isMcClientEventName('mc.nope')).toBe(false);

    const throwing = jest.fn(() => { throw new Error('boom'); });
    const other = jest.fn();
    await client.on('chat', throwing);
    await client.on('chat', other);

    channel.emit('MC_CLIENT_EVENT', null);
    channel.emit('MC_CLIENT_EVENT', { clientId: 1, name: 'mc.chat' });
    channel.emit('MC_CLIENT_EVENT', { clientId: 'a', name: 'mc.unknown' });
    expect(throwing).not.toHaveBeenCalled();

    channel.emit('MC_CLIENT_EVENT', { clientId: 'a', name: 'mc.chat', data: 1 });
    expect(other).toHaveBeenCalledWith(1);
  });
});

describe('WorkerMcServer & McServer', () => {
  it('forwards typed requests on worker and main handles', async () => {
    const channel = new FakeChannel();
    const server = WorkerMcServer.get(channel, 'srv');
    expect(WorkerMcServer.get(channel, 'srv')).toBe(server);

    await server.apiCapabilities();
    await server.kickPlayer('Steve', 'afk');
    expect(channel.sendAsync.mock.calls).toEqual([
      ['MC_SERVER_REQUEST', { serverId: 'srv', method: 'server.api.capabilities', params: undefined }],
      ['MC_SERVER_REQUEST', { serverId: 'srv', method: 'server.players.kick', params: { player: 'Steve', reason: 'afk' } }],
    ]);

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
