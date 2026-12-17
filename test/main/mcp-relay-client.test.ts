import { generateKeyPairSync } from 'node:crypto';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import McpRelayClient from '../../src/main/src/functions/mcp/McpRelayClient';
import type McpStorage from '../../src/main/src/functions/mcp/McpStorage';

jest.mock('ws', () => jest.fn());

describe('MCP desktop reconnects', () => {
  const identity = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  let socket: EventEmitter;
  let client: McpRelayClient;

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response());
    jest.mocked(WebSocket).mockImplementation(() => {
      socket = Object.assign(new EventEmitter(), {
        close: jest.fn(),
        send: jest.fn(),
      });
      return socket as WebSocket;
    });
    client = new McpRelayClient(
      {
        installationId: 'abc',
        getOrCreateRelayIdentity: () => identity,
      } as unknown as McpStorage,
      jest.fn(),
      jest.fn(),
      jest.fn(),
      jest.fn(),
    );
    client.start();
    await jest.advanceTimersByTimeAsync(0);
    socket.emit('open');
  });

  afterEach(() => {
    client.stop();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test.each([
    [4001, ''],
    [1012, 'Replaced by a newer connection'],
  ] as const)(
    'stays stopped after replacement (%i) until restarted',
    async (code, reason) => {
      socket.emit('close', code, Buffer.from(reason));
      await jest.advanceTimersByTimeAsync(60_000);
      expect(fetch).toHaveBeenCalledTimes(1);
      client.start();
      await jest.advanceTimersByTimeAsync(0);
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );

  test('backs off after short connections and resets after a stable connection', async () => {
    socket.emit('error', new Error('network'));
    socket.emit('close', 1012, Buffer.from('Service restart'));
    await jest.advanceTimersByTimeAsync(1000);
    expect(fetch).toHaveBeenCalledTimes(2);
    socket.emit('open');
    socket.emit('close', 1006);
    await jest.advanceTimersByTimeAsync(1999);
    expect(fetch).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(3);
    socket.emit('open');
    await jest.advanceTimersByTimeAsync(45_000);
    socket.emit('close', 1006);
    await jest.advanceTimersByTimeAsync(1000);
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});
