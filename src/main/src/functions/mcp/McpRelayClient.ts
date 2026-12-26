import { createPrivateKey, randomUUID, sign } from 'node:crypto';
import WebSocket from 'ws';
import {
  JNBOT_MCP_RELAY_ORIGIN,
  type McpCapability,
} from '../../../../common/mcp';
import type McpStorage from './McpStorage';

type RelayClient = { id: string; token: string };

type PairingFrame = {
  type: 'pairing_request';
  pairingId: string;
  code: string;
  clientName: string;
  requestedScopes: McpCapability[];
  expiresAt: number;
};

type RequestFrame = {
  type: 'request';
  id: string;
  installationId: string;
  clientId: string;
  scopes: McpCapability[];
  nonce: string;
  timestamp: number;
  method: string;
  headers: Record<string, string>;
  body: string;
};

type RelayFrame = PairingFrame | RequestFrame;

/** A network switch leaves the socket "open" without a close event; a missed heartbeat is the only sign. */
const HEARTBEAT_MS = 20_000;
const HEARTBEAT_TIMEOUT_MS = 45_000;

export class McpRelayClient {
  private socket?: WebSocket;
  private running = false;
  private reconnectTimer?: NodeJS.Timeout;
  private pairingSyncTimer?: NodeJS.Timeout;
  private heartbeatTimer?: NodeJS.Timeout;
  private lastSeen = 0;
  private reconnectAttempt = 0;
  /** Bumped on stop, so a connect from an earlier run gives up. */
  private run = 0;
  private readonly seenNonces = new Map<string, number>();

  constructor(
    private readonly storage: McpStorage,
    private readonly localEndpoint: () => string | undefined,
    private readonly onPairing: (frame: PairingFrame) => void,
    private readonly onStatus: (connected: boolean) => void,
    private readonly getClient: (clientId: string) => RelayClient | undefined,
  ) {}

  get connected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.reconnectAttempt = 0;
    void this.connect();
  }

  stop(): void {
    this.running = false;
    this.run++;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.stopTimers();
    // Detach first: a late close event must not touch the next run's socket.
    this.socket?.removeAllListeners().on('error', () => {}).close(1000, 'MCP disabled');
    this.socket = undefined;
    this.onStatus(false);
  }

  sendPairingDecision(
    pairingId: string,
    approved: boolean,
    localClientId?: string,
    scopes?: McpCapability[],
  ): void {
    this.send({
      type: 'pairing_decision',
      pairingId,
      approved,
      localClientId,
      scopes,
    });
  }

  private async connect(): Promise<void> {
    const run = this.run;
    try {
      await this.registerIdentity();
      if (!this.running || run !== this.run) return;
      const identity = this.storage.getOrCreateRelayIdentity();
      const timestamp = Date.now();
      const nonce = randomUUID();
      const message = [this.storage.installationId, timestamp, nonce].join(
        '\n',
      );
      const socketUrl = new URL(
        `/desktop/i/${this.storage.installationId}/socket`,
        JNBOT_MCP_RELAY_ORIGIN,
      );
      socketUrl.protocol = 'wss:';
      const socket = new WebSocket(socketUrl, {
        headers: {
          'x-jnbot-installation': this.storage.installationId,
          'x-jnbot-timestamp': String(timestamp),
          'x-jnbot-nonce': nonce,
          'x-jnbot-signature': this.signature(identity.privateKey, message),
        },
        maxPayload: 2 * 1024 * 1024,
        handshakeTimeout: 15_000,
      });
      this.socket = socket;
      let openedAt: number | undefined;
      socket.on('open', () => {
        openedAt = Date.now();
        this.lastSeen = Date.now();
        this.onStatus(true);
        this.syncPairings();
        this.pairingSyncTimer = setInterval(() => this.syncPairings(), 15_000);
        this.heartbeatTimer = setInterval(() => this.heartbeat(socket), HEARTBEAT_MS);
      });
      socket.on('message', (data) => {
        this.lastSeen = Date.now();
        const message = data.toString();
        if (message !== 'pong') void this.handleMessage(message);
      });
      socket.on('close', (code, reason) => {
        // Older relays used the generic service-restart code for replacement.
        if (code === 4001 || (code === 1012 && reason.toString() === 'Replaced by a newer connection')) {
          this.stop();
          return;
        }
        if (openedAt !== undefined && Date.now() - openedAt >= HEARTBEAT_TIMEOUT_MS)
          this.reconnectAttempt = 0;
        this.disconnected();
      });
      // ws emits close after errors. Keep the close code and schedule only one retry.
      socket.on('error', () => {});
    } catch {
      if (run === this.run) this.disconnected();
    }
  }

  private async registerIdentity(): Promise<void> {
    const identity = this.storage.getOrCreateRelayIdentity();
    const timestamp = Date.now();
    const nonce = randomUUID();
    const message = [
      this.storage.installationId,
      timestamp,
      nonce,
      identity.publicKey,
    ].join('\n');
    const response = await fetch(
      `${JNBOT_MCP_RELAY_ORIGIN}/desktop/i/${this.storage.installationId}/register`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          installationId: this.storage.installationId,
          publicKey: identity.publicKey,
          timestamp,
          nonce,
          signature: this.signature(identity.privateKey, message),
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!response.ok)
      throw new Error(`Relay registration failed (${response.status})`);
  }

  private async handleMessage(message: string): Promise<void> {
    let frame: RelayFrame;
    try {
      frame = JSON.parse(message) as RelayFrame;
    } catch {
      return;
    }
    if (frame.type === 'pairing_request') {
      this.onPairing(frame);
      return;
    }
    if (
      frame.installationId !== this.storage.installationId ||
      Math.abs(Date.now() - frame.timestamp) > 60_000 ||
      this.replayed(frame.nonce)
    ) {
      return this.respond(
        frame.id,
        403,
        {},
        JSON.stringify({ error: 'invalid_relay_frame' }),
      );
    }
    const client = this.getClient(frame.clientId);
    const token = client?.token;
    const endpoint = this.localEndpoint();
    if (
      !client ||
      !token ||
      !endpoint
    ) {
      return this.respond(
        frame.id,
        403,
        {},
        JSON.stringify({ error: 'local_grant_denied' }),
      );
    }
    try {
      // A plain record (the relay sends lowercase names): the mobile fetch shim ignores `Headers` instances.
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        ...frame.headers,
        authorization: `Bearer ${token}`,
      };
      // Responses are relayed whole, so a long-lived listen stream cannot pass.
      if (headers['mcp-method'] === 'subscriptions/listen') {
        let id = null;
        try {
          id = JSON.parse(frame.body).id ?? null;
        } catch {}
        return this.respond(frame.id, 200, { 'content-type': 'application/json' }, JSON.stringify({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: 'Live updates are not available through the JNbot relay.' },
        }));
      }
      const response = await fetch(endpoint, {
        method: frame.method,
        headers,
        body:
          frame.method === 'GET' || frame.method === 'HEAD'
            ? undefined
            : frame.body,
        signal: AbortSignal.timeout(25_000),
      });
      const responseHeaders: Record<string, string> = {};
      for (const name of ['content-type', 'mcp-session-id']) {
        const value = response.headers.get(name);
        if (value) responseHeaders[name] = value;
      }
      this.respond(
        frame.id,
        response.status,
        responseHeaders,
        await response.text(),
      );
    } catch {
      this.respond(
        frame.id,
        504,
        {},
        JSON.stringify({ error: 'local_timeout' }),
      );
    }
  }

  private respond(
    id: string,
    status: number,
    headers: Record<string, string>,
    body: string,
  ): void {
    this.send({ type: 'response', id, status, headers, body });
  }

  private send(frame: unknown): void {
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify(frame));
  }

  private signature(privateKey: string, message: string): string {
    return sign(
      null,
      Buffer.from(message),
      createPrivateKey(privateKey),
    ).toString('base64url');
  }

  private replayed(nonce: string): boolean {
    const now = Date.now();
    for (const [value, seenAt] of this.seenNonces)
      if (seenAt < now - 2 * 60_000) this.seenNonces.delete(value);
    if (this.seenNonces.has(nonce)) return true;
    this.seenNonces.set(nonce, now);
    return false;
  }

  private syncPairings(): void {
    this.send({ type: 'sync_pairings' });
  }

  private heartbeat(socket: WebSocket): void {
    if (Date.now() - this.lastSeen > HEARTBEAT_TIMEOUT_MS) socket.terminate();
    else if (socket.readyState === WebSocket.OPEN) socket.send('ping');
  }

  private stopTimers(): void {
    clearInterval(this.pairingSyncTimer);
    clearInterval(this.heartbeatTimer);
    this.pairingSyncTimer = this.heartbeatTimer = undefined;
  }

  private disconnected(): void {
    this.stopTimers();
    // Keep a no-op error listener: an unhandled late `error` would crash the backend.
    if (this.socket) this.socket.removeAllListeners().on('error', () => {});
    this.socket = undefined;
    this.onStatus(false);
    if (!this.running || this.reconnectTimer) return;
    const delay = Math.min(30_000, 1_000 * 2 ** this.reconnectAttempt++);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.connect();
    }, delay);
  }
}

export type { PairingFrame };
export default McpRelayClient;
