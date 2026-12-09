import {
  BACKEND,
  FIELD_BASE,
  KIND_FACTOR,
  MAX_FIELD_ID,
  MessageRouter,
  Messenger,
  RunIdAllocator,
  clientAddress,
  decodeAddress,
  formatAddress,
  workerBotAddress,
  workerProfileAddress,
  workerScriptAddress,
  decodeNetworkFrame,
  encodeNetworkFrame,
  materializeFrame,
} from '../../src/common/messaging';
import type {
  EndpointTransport,
  Address,
  RegisteredRoute,
  TransportFrame,
} from '../../src/common/messaging';
import { BotMessenger } from '../../src/main/src/workers/lib/BotMessenger';
import type { Bot } from '../../src/main/src/workers/workerTypes';

class TestTransport implements EndpointTransport {
  receiver?: (frame: TransportFrame) => void;
  sent: TransportFrame[] = [];
  received: TransportFrame[] = [];

  send(frame: TransportFrame): void {
    this.sent.push(frame);
  }

  async sendAsync(frame: TransportFrame): Promise<void> {
    this.send(frame);
  }

  subscribe(receiver: (frame: TransportFrame) => void): () => void {
    this.receiver = receiver;
    return () => {
      this.receiver = undefined;
    };
  }

  receive(frame: TransportFrame): void {
    this.received.push(frame);
    this.receiver?.(frame);
  }
}

function route(
  address: Address,
  transport: TestTransport,
  profileId?: number,
): RegisteredRoute {
  return {
    route: { id: String(address), address, profileId },
    address,
    profileId,
    send: (frame) => transport.receive(frame),
    sendAsync: async (frame) => transport.receive(frame),
  };
}

describe('messaging addresses', () => {
  test('round-trips boundary addresses without signed 32-bit truncation', () => {
    for (const id of [1, 5000, MAX_FIELD_ID]) {
      expect(decodeAddress(clientAddress(id))).toMatchObject({ kind: 'client', leafId: id });
      expect(decodeAddress(workerProfileAddress(id))).toMatchObject({ kind: 'worker', profileId: id, scriptId: 0, leafId: 0 });
      expect(decodeAddress(workerScriptAddress(id, id))).toMatchObject({ profileId: id, scriptId: id, leafId: 0 });
      expect(decodeAddress(workerBotAddress(id, id, id))).toMatchObject({ profileId: id, scriptId: id, leafId: id });
    }
    const address = workerBotAddress(5000, 5000, 5000);
    expect(address).toBeGreaterThan(2 ** 32);
    expect(address).toBeLessThan(2 ** 48);
    expect(formatAddress(address)).toBe('worker:5000/5000/5000');
  });

  test('rejects invalid addresses and never wraps allocator', () => {
    expect(() => clientAddress(0)).toThrow();
    expect(() => workerBotAddress(1, 0, 1)).toThrow();
    expect(() => workerScriptAddress(1, FIELD_BASE)).toThrow();
    expect(() => decodeAddress(1 as Address)).toThrow();
    expect(() => decodeAddress((8 * KIND_FACTOR) as Address)).toThrow();

    const allocator = new RunIdAllocator('test');
    for (let i = 1; i <= MAX_FIELD_ID; i += 1) expect(allocator.allocate()).toBe(i);
    expect(() => allocator.allocate()).toThrow('ID space exhausted');
  });
});

describe('messenger request routing', () => {
  test('shared worker delivery ignores responses addressed to another messenger', async () => {
    const scriptTransport = new TestTransport();
    const botTransport = new TestTransport();
    const script = new Messenger(workerScriptAddress(1, 1), scriptTransport);
    const bot = new Messenger(workerBotAddress(1, 1, 4), botTransport);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const pending = script.request('worker:action', BACKEND);
      const request = scriptTransport.sent[0].envelope;
      const response: TransportFrame = {
        envelope: { ...request, type: 'response', from: BACKEND, to: script.address, data: 'done' },
      };
      botTransport.receive(response);
      scriptTransport.receive(response);
      await expect(pending).resolves.toBe('done');
      expect(warn).not.toHaveBeenCalled();
      scriptTransport.receive(response);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
      await script.close();
      await bot.close();
    }
  });

  test('routes concurrent requests and backend-to-bot requests accurately', async () => {
    const backendTransport = new TestTransport();
    const backend = new Messenger(BACKEND, backendTransport, 1000);
    const router = new MessageRouter((frame) => backendTransport.receive(frame));
    backendTransport.send = (frame) => router.receive(null, frame);

    const firstAddress = clientAddress(1);
    const secondAddress = clientAddress(2);
    const scriptAddress = workerScriptAddress(1, 1);
    const botAddress = workerBotAddress(1, 1, 7);
    const firstTransport = new TestTransport();
    const secondTransport = new TestTransport();
    const workerTransport = new TestTransport();
    const firstRoute = route(firstAddress, firstTransport);
    const secondRoute = route(secondAddress, secondTransport);
    const workerRoute = route(scriptAddress, workerTransport, 1);
    router.register(firstRoute);
    router.register(secondRoute);
    router.register(workerRoute);
    firstTransport.send = (frame) => router.receive(firstRoute, frame);
    secondTransport.send = (frame) => router.receive(secondRoute, frame);
    workerTransport.send = (frame) => router.receive(workerRoute, frame);

    const first = new Messenger(firstAddress, firstTransport, 1000);
    const second = new Messenger(secondAddress, secondTransport, 1000);
    const worker = new Messenger(scriptAddress, workerTransport, 1000);

    backend.sub('lookup', BACKEND, async (data) => {
      const value = data as number;
      await new Promise((resolve) => setTimeout(resolve, value === 1 ? 10 : 1));
      return `result-${value}`;
    });
    worker.sub('bot:get', scriptAddress, (_data, context) => {
      expect(context.destination).toBe(botAddress);
      return 'bot-result';
    });

    await expect(
      Promise.all([
        first.request('lookup', BACKEND, 1),
        second.request('lookup', BACKEND, 2),
        backend.request('bot:get', botAddress),
      ]),
    ).resolves.toEqual(['result-1', 'result-2', 'bot-result']);
  });

  test('preserves reverse routes for unbounded and custom-TTL requests exceeding router TTL', async () => {
    const senderAddress = clientAddress(1);
    const receiverAddress = workerScriptAddress(1, 1);
    const senderTransport = new TestTransport();
    const receiverTransport = new TestTransport();
    const senderRoute = route(senderAddress, senderTransport);
    const receiverRoute = route(receiverAddress, receiverTransport, 1);
    const router = new MessageRouter(() => undefined, 5);
    router.register(senderRoute);
    router.register(receiverRoute);
    senderTransport.send = (frame) => router.receive(senderRoute, frame);
    receiverTransport.send = (frame) => router.receive(receiverRoute, frame);

    const sender = new Messenger(senderAddress, senderTransport, 100);
    const receiver = new Messenger(receiverAddress, receiverTransport, 100);
    receiver.sub('work', receiverAddress, async (label) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return `done-${label}`;
    });

    await expect(
      Promise.all([
        sender.request('work', receiverAddress, 'unbounded', { timeoutMs: 0 }),
        sender.request('work', receiverAddress, 'custom', { timeoutMs: 50 }),
      ]),
    ).resolves.toEqual(['done-unbounded', 'done-custom']);
  });

  test('rejects forged origins', () => {
    const transport = new TestTransport();
    const address = clientAddress(1);
    const registered = route(address, transport);
    const router = new MessageRouter(() => undefined);
    router.register(registered);
    expect(() =>
      router.receive(registered, {
        envelope: {
          version: 1,
          type: 'send',
          event: 'forged',
          to: BACKEND,
          from: clientAddress(2),
          data: null,
        },
      }),
    ).toThrow('Forged message origin');
  });

  test('broadcasts only to subscribed matching routes and isolates same-named bot subscriptions', () => {
    const clientAddr = clientAddress(1);
    const firstScript = workerScriptAddress(1, 1);
    const secondScript = workerScriptAddress(1, 2);
    const firstBot = workerBotAddress(1, 1, 1);
    const secondBot = workerBotAddress(1, 2, 1);
    const clientTransport = new TestTransport();
    const firstWorkerTransport = new TestTransport();
    const secondWorkerTransport = new TestTransport();
    const clientRoute = route(clientAddr, clientTransport, 1);
    const firstWorkerRoute = route(firstScript, firstWorkerTransport, 1);
    const secondWorkerRoute = route(secondScript, secondWorkerTransport, 1);
    const router = new MessageRouter(() => undefined);
    router.register(clientRoute);
    router.register(firstWorkerRoute);
    router.register(secondWorkerRoute);
    clientTransport.send = (frame) => router.receive(clientRoute, frame);
    firstWorkerTransport.send = (frame) => router.receive(firstWorkerRoute, frame);
    secondWorkerTransport.send = (frame) => router.receive(secondWorkerRoute, frame);

    for (const registered of [clientRoute, firstWorkerRoute]) {
      router.receive(registered, {
        envelope: { version: 1, type: 'subscribe', event: 'settings', to: registered.address, from: registered.address, data: undefined },
      });
    }
    router.receive(null, {
      envelope: { version: 1, type: 'publish', event: 'settings', to: { broadcast: 'clients' }, from: BACKEND, data: { enabled: true } },
    });
    expect(clientTransport.received).toHaveLength(1);
    expect(firstWorkerTransport.received).toHaveLength(0);

    const client = new Messenger(clientAddr, clientTransport, 1000);
    const first = new Messenger(firstBot, firstWorkerTransport, 1000);
    const second = new Messenger(secondBot, secondWorkerTransport, 1000);
    const firstValues: unknown[] = [];
    const secondValues: unknown[] = [];
    const unsubscribeFirst = client.sub('inventory', firstBot, (data) => firstValues.push(data));
    client.sub('inventory', secondBot, (data) => secondValues.push(data));

    first.send('inventory', clientAddr, ['first']);
    second.send('inventory', clientAddr, ['second']);
    unsubscribeFirst();
    first.send('inventory', clientAddr, ['ignored']);
    expect(firstValues).toEqual([['first']]);
    expect(secondValues).toEqual([['second']]);
  });

  test('network framing preserves opaque payloads and encodes void responses', () => {
    const payload = { nested: ['unchanged', 42] };
    const encoded = encodeNetworkFrame({
      envelope: { version: 1, type: 'send', event: 'opaque', to: BACKEND, from: clientAddress(1), data: payload },
    });
    const decoded = decodeNetworkFrame(encoded);
    expect(decoded.envelope.data).toBeUndefined();
    expect(decoded.encodedPayload).toBe(JSON.stringify(payload));
    expect(encodeNetworkFrame(decoded)).toBe(encoded);

    const voidEncoded = encodeNetworkFrame({
      envelope: { version: 1, type: 'response', event: 'delete', to: clientAddress(1), from: BACKEND, correlationId: 1, data: undefined },
    });
    expect(materializeFrame(decodeNetworkFrame(voidEncoded)).envelope.data).toBeNull();
  });

  test('BotMessenger batches throttled payloads and honors ignorePrevious', async () => {
    jest.useFakeTimers();
    try {
      const client = clientAddress(1);
      const batched = new BotMessenger(1, 1, { botId: 7 } as Bot);
      const sendBatched = jest.spyOn(batched, 'send');
      (batched as unknown as { onSubscribe: (m: unknown) => void }).onSubscribe({
        event: 'movement', from: client, data: { throttle: 20 },
      });
      batched.publish('movement', [1, 2, 3]);
      batched.publish('movement', [4, 5, 6]);
      expect(sendBatched).not.toHaveBeenCalled();
      jest.advanceTimersByTime(20);
      expect(sendBatched).toHaveBeenCalledWith('movement', client, [[1, 2, 3], [4, 5, 6]]);
      await batched.close();

      const latestOnly = new BotMessenger(1, 1, { botId: 8 } as Bot);
      const sendLatest = jest.spyOn(latestOnly, 'send');
      (latestOnly as unknown as { onSubscribe: (m: unknown) => void }).onSubscribe({
        event: 'movement', from: client, data: { throttle: 20, ignorePrevious: true },
      });
      latestOnly.publish('movement', 'old');
      latestOnly.publish('movement', 'latest');
      jest.advanceTimersByTime(20);
      expect(sendLatest).toHaveBeenCalledWith('movement', client, ['latest']);
      await latestOnly.close();
    } finally {
      jest.useRealTimers();
    }
  });
});
