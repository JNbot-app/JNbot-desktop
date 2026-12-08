import { MC_CLIENT_METHODS, callMcClientMethod } from '../../src/common/mcClientMethods';
import McClient from '../../src/main/src/functions/minecraft/bridge/McClient';
import WorkerMcClient from '../../src/main/src/workers/lib/WorkerMcClient';

const recorder = (response: unknown = { ok: true }) => {
  const requests: [string, unknown][] = [];
  const request = async (rpc: string, params?: unknown) => {
    requests.push([rpc, params]);
    return response;
  };
  return { requests, request };
};

describe('callMcClientMethod', () => {
  it.each([
    ['getHealth', 'ignored', ['mc.getHealth', undefined]],
    ['goto', { x: 1 }, ['mc.pathfinder.goto', { x: 1 }]],
    ['goto', undefined, ['mc.pathfinder.goto', {}]],
    ['chat', 'hi', ['mc.chat', { message: 'hi' }]],
    ['stopTask', 't1', ['mc.task.stop', { taskId: 't1' }]],
    ['stopTask', undefined, ['mc.task.stop', {}]],
    ['click', undefined, ['mc.input.click', { button: 'left' }]],
    ['look', { yaw: 1, pitch: 2 }, ['mc.input.look', { mode: 'absolute', yaw: 1, pitch: 2 }]],
  ])('%s(%j) sends the mod request', async (method, arg, expected) => {
    const { requests, request } = recorder();
    await callMcClientMethod(request, method, arg);
    expect(requests).toEqual([expected]);
  });

  it('reads results the way the method promises', async () => {
    await expect(callMcClientMethod(recorder({ count: 4 }).request, 'countInventoryItem', 'dirt')).resolves.toBe(4);
    await expect(callMcClientMethod(recorder({ results: [1] }).request, 'runSequence', [])).resolves.toEqual([1]);
    await expect(callMcClientMethod(recorder({ ok: true }).request, 'chat', 'hi')).resolves.toBeUndefined();
    await expect(callMcClientMethod(recorder({ x: 1 }).request, 'getCurrentPosition', undefined)).resolves.toEqual({ x: 1 });
  });

  it('rejects names that are not client methods', async () => {
    const { request } = recorder();
    await expect(callMcClientMethod(request, 'toString', undefined)).rejects.toThrow('Unknown Minecraft client method');
    await expect(callMcClientMethod(request, 'request', undefined)).rejects.toThrow('Unknown Minecraft client method');
  });

  it('uses one mod request name per method', () => {
    const rpcs = Object.values(MC_CLIENT_METHODS).map(([rpc]) => rpc);
    expect(new Set(rpcs).size).toBe(rpcs.length);
    expect(rpcs.every((rpc) => rpc.startsWith('mc.'))).toBe(true);
  });
});

describe('client handles', () => {
  const connect = () => {
    const sent: unknown[][] = [];
    const server = {
      sendRequest: async (...args: unknown[]) => {
        sent.push(args);
        return { count: 2 };
      },
    };
    const main = new McClient(server as any, 'c1');
    const channel = {
      send: jest.fn(),
      onMessage: () => () => {},
      // What BotEvents.MC_CLIENT_METHOD does with a worker call.
      sendAsync: async (_event: string, { method, params }: any) =>
        method === 'request' ? main.request(params) : main.call(method, params),
    };
    return { sent, main, worker: WorkerMcClient.get(channel as any, 'c1') };
  };

  it('gives every table method to both handles', () => {
    const { main, worker } = connect();
    for (const method of Object.keys(MC_CLIENT_METHODS)) {
      expect(typeof (main as any)[method]).toBe('function');
      expect(typeof (worker as any)[method]).toBe('function');
    }
  });

  it('runs worker calls on the main client', async () => {
    const { sent, worker } = connect();
    await expect(worker.countInventoryItem('dirt')).resolves.toBe(2);
    await worker.request('mc.custom', { a: 1 });
    await worker.request({ method: 'mc.other' });
    expect(sent).toEqual([
      ['c1', 'mc.inventory.count', { matching: 'dirt' }],
      ['c1', 'mc.custom', { a: 1 }],
      ['c1', 'mc.other', undefined],
    ]);
  });

  it('waits for a condition on either side', async () => {
    const { main } = connect();
    let n = 0;
    await expect(main.waitFor(async () => ++n, (v) => v === 2, { intervalMs: 1 })).resolves.toBe(2);
    await expect(main.waitFor(async () => 0, () => false, { timeoutMs: 0 })).rejects.toThrow('timed out');
  });
});
