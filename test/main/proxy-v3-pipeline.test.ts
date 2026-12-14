import { createSerializer, states } from 'minecraft-protocol';
import ChunkFactory from 'prismarine-chunk';
import { ProxyStateCompiler } from '../../src/main/src/workers/bot/proxyV3/ProxyStateCompiler';
import {
  PacketContext,
  PacketPipeline,
} from '../../src/main/src/workers/bot/proxyV3/PacketPipeline';

const packet = (direction: 'c2s' | 's2c' = 'c2s') =>
  new PacketContext({
    name: 'chat',
    state: states.PLAY,
    direction,
    data: { message: 'hello' },
    buffer: Buffer.from([0x01]),
  });

const semanticSnapshot = (overrides: Record<string, unknown> = {}) => ({
  protocol: 774,
  boundary: 0,
  capabilities: ['world', 'inventory', 'health', 'position'],
  handshake: { configuration: [], login: Buffer.from([1]), singletons: [] },
  game: { viewDistance: 8, dimension: { name: 'overworld', minY: -64, height: 384 } },
  player: {
    position: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 },
    health: 20,
    food: 20,
    foodSaturation: 5,
    experienceBar: 0,
    experienceLevel: 0,
    totalExperience: 0,
    selectedSlot: 0,
  },
  world: { chunks: [] as any[] },
  inventory: { items: [] },
  ...overrides,
});

const compile = (version: string | number, snapshot: any) => [
  ...new ProxyStateCompiler(version).compile(snapshot),
];

function decodeChunk(version: string, data: any, minY: number, worldHeight: number) {
  const serializer = createSerializer({ state: states.PLAY, isServer: true, version } as any);
  const raw = serializer.createPacketBuffer({ name: 'map_chunk', params: data });
  const decoded = serializer.proto.parsePacketBuffer('packet', raw).data.params;
  serializer.destroy();
  const Chunk = ChunkFactory(version) as any;
  new Chunk({ minY, worldHeight }).load(decoded.chunkData);
}

describe('proxy state compiler', () => {
  test('orders terrain dismiss, position, chunk batch, and entities without login', () => {
    const Chunk = ChunkFactory('1.21.11') as any;
    const column = new Chunk({ minY: -64, worldHeight: 384 });
    const names = compile(
      '1.21.11',
      semanticSnapshot({
        world: { chunks: [{ x: 0, z: 0, column: column.toJson(), heightmaps: [] }] },
        entities: [
          {
            id: 200,
            uuid: '11111111-1111-1111-1111-111111111111',
            type: 1,
            name: 'zombie',
            position: { x: 10, y: 64, z: 10 },
          },
        ],
      }),
    ).map((p) => p.name);
    expect(names).not.toContain('login');
    expect(names.indexOf('game_state_change')).toBeLessThan(names.indexOf('position'));
    expect(names.indexOf('position')).toBeLessThan(names.indexOf('chunk_batch_start'));
    expect(names.indexOf('chunk_batch_start')).toBeLessThan(names.indexOf('map_chunk'));
    expect(names.indexOf('map_chunk')).toBeLessThan(names.indexOf('chunk_batch_finished'));
    expect(names.indexOf('chunk_batch_finished')).toBeLessThan(names.indexOf('spawn_entity'));
  });

  test('rejects a snapshot for another protocol', () => {
    expect(() => compile('1.21.11', semanticSnapshot({ protocol: 47 }))).toThrow(
      'different protocol',
    );
  });

  test('round-trips 1.21.11 chunk data with a custom dimension height', () => {
    const minY = 0;
    const height = 256;
    const Chunk = ChunkFactory('1.21.11') as any;
    const column = new Chunk({ minY, worldHeight: height });
    const snapshot = semanticSnapshot({
      game: { dimension: { name: 'overworld', minY, height } },
      world: { chunks: [{ x: 0, z: 0, column: column.toJson(), heightmaps: [] }] },
    });
    const chunk = (compile('1.21.11', snapshot)).find((p) => p.name === 'map_chunk');
    expect(chunk?.data.heightmaps).toEqual([]);
    expect(() => decodeChunk('1.21.11', chunk.data, minY, height)).not.toThrow();
  });
});

describe('proxy v3 packet pipeline', () => {
  test('runs matching handlers once in registration order', () => {
    const pipeline = new PacketPipeline();
    const calls: string[] = [];
    const shared = () => calls.push('shared');

    pipeline.on('chat', () => calls.push('named-first'));
    pipeline.on('*', () => calls.push('wildcard-second'));
    pipeline.on(['*', 'chat'], shared);
    pipeline.run(packet());

    expect(calls).toEqual(['named-first', 'wildcard-second', 'shared']);
  });

  test('rolls back edits and injections when a handler fails', () => {
    const pipeline = new PacketPipeline();
    const context = packet();
    const later = jest.fn();

    pipeline.on('chat', (ctx) => {
      ctx.data.message = 'changed';
      ctx.markModified().inject('keep_alive', { keepAliveId: 1 }).drop();
      throw new Error('broken plugin');
    });
    pipeline.on('chat', later);

    pipeline.run(context);

    expect(context.data).toEqual({ message: 'hello' });
    expect(context.isModified).toBe(false);
    expect(context.isDropped).toBe(true);
    expect(context.injected).toEqual([]);
    expect(context.failure?.code).toBe('handler_error');
    expect(later).not.toHaveBeenCalled();
  });

  test('rejects async packet handlers and restores original output', () => {
    const pipeline = new PacketPipeline();
    const context = packet();

    pipeline.on('chat', ((ctx: PacketContext) => {
      ctx.data.message = 'late';
      ctx.markModified();
      return Promise.resolve();
    }) as any);

    pipeline.run(context);

    expect(context.data).toEqual({ message: 'hello' });
    expect(context.isModified).toBe(false);
    expect(context.failure?.code).toBe('async_handler');
  });
});
