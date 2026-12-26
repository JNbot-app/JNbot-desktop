import { DurableObject } from 'cloudflare:workers';
import {
  secureJson,
  sha256,
  validInstallationId,
  verifyEd25519,
} from './security';
import type { DesktopAttachment, DesktopFrame, RelayFrame } from './types';

type PendingResponse = {
  resolve(response: Response): void;
  timeout: ReturnType<typeof setTimeout>;
  /** Set for discovery calls, whose result is replayed while the desktop is offline. */
  cacheKey?: string;
};

type JsonRpcMessage = {
  id?: string | number | null;
  method?: string;
  params?: { protocolVersion?: string; cursor?: string };
};

/** Answers that let a client stay connected while JNbot is closed; tool calls explain why they fail. */
const CACHED_METHODS = new Set([
  'initialize',
  'server/discover',
  'tools/list',
  'prompts/list',
  'resources/list',
  'resources/templates/list',
]);
const OFFLINE_MESSAGE =
  'JNbot is not open on the computer. Ask the user to open JNbot, then try again.';

type PairingRow = {
  id: string;
  code: string;
  client_name: string;
  request_hash: string;
  requested_scopes: string;
  approved_scopes: string | null;
  local_client_id: string | null;
  status: string;
  expires_at: number;
};

const MAX_BODY_BYTES = 1024 * 1024;
const FORWARD_TIMEOUT_MS = 20_000;
// Allow a short burst on network changes, then one attempt per thirty seconds per route.
const DESKTOP_BURST = 6;
const DESKTOP_REFILL_MS = 30_000;
const CLOCK_SKEW_MS = 60_000;
/** Desktop heartbeat, answered by the runtime without waking the object. */
const HEARTBEAT = new WebSocketRequestResponsePair('ping', 'pong');

export class InstallationRelay extends DurableObject<Env> {
  private readonly pending = new Map<string, PendingResponse>();

  private readonly desktopLimits = new Map<string, number>();
  private nextCleanup?: number;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(HEARTBEAT);
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS installation (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        public_key TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        revoked_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS nonces (
        nonce_hash TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pairings (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL,
        client_name TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        requested_scopes TEXT NOT NULL,
        approved_scopes TEXT,
        local_client_id TEXT,
        status TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS grants (
        client_hash TEXT PRIMARY KEY,
        local_client_hash TEXT NOT NULL,
        scopes TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        revoked_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS rate_buckets (
        bucket INTEGER PRIMARY KEY,
        count INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS discovery_cache (
        key TEXT PRIMARY KEY,
        result TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit (
        id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        event TEXT NOT NULL,
        decision TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS audit_timestamp ON audit(timestamp);
      CREATE INDEX IF NOT EXISTS nonces_expiry ON nonces(expires_at);
    `);
  }

  // Persist across hibernation, but reject repeated attempts without touching storage.
  private limitDesktop(route: 'register' | 'socket'): Response | undefined {
    const now = Date.now();
    const key = `limit:${route}`;
    const next = this.desktopLimits.get(key) ?? this.ctx.storage.kv.get<number>(key) ?? 0;
    const wait = next - (DESKTOP_BURST - 1) * DESKTOP_REFILL_MS - now;
    if (wait > 0) {
      this.desktopLimits.set(key, next);
      const response = secureJson({ error: 'rate_limited' }, 429);
      response.headers.set('retry-after', String(Math.ceil(wait / 1000)));
      return response;
    }
    const updated = Math.max(now, next) + DESKTOP_REFILL_MS;
    this.ctx.storage.kv.put(key, updated);
    this.desktopLimits.set(key, updated);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/desktop/register' && request.method === 'POST')
      return this.limitDesktop('register') ?? this.register(request);
    if (url.pathname === '/desktop/socket') return this.connectDesktop(request);
    if (url.pathname === '/pair/start' && request.method === 'POST')
      return this.startPairing(request);
    if (url.pathname === '/pair/status') return this.pairingStatus(url);
    if (url.pathname === '/mcp') return this.forwardMcp(request);
    if (url.pathname === '/revoke' && request.method === 'POST')
      return this.revoke(request);
    return secureJson({ error: 'not_found' }, 404);
  }

  async webSocketMessage(
    webSocket: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    const attachment =
      webSocket.deserializeAttachment() as DesktopAttachment | null;
    if (attachment?.role !== 'desktop')
      return webSocket.close(1008, 'Invalid attachment');
    if (typeof message !== 'string' || message.length > MAX_BODY_BYTES + 16_384)
      return webSocket.close(1009, 'Frame too large');
    let frame: DesktopFrame;
    try {
      frame = JSON.parse(message) as DesktopFrame;
    } catch {
      return webSocket.close(1007, 'Invalid JSON');
    }
    if (frame.type === 'response') {
      const pending = this.pending.get(frame.id);
      if (!pending) return;
      this.pending.delete(frame.id);
      clearTimeout(pending.timeout);
      if (pending.cacheKey && frame.status === 200)
        this.cacheDiscovery(pending.cacheKey, frame);
      pending.resolve(
        new Response(frame.body, {
          status: Math.min(599, Math.max(200, frame.status)),
          headers: this.safeResponseHeaders(frame.headers),
        }),
      );
      return;
    }
    if (frame.type === 'pairing_decision')
      await this.recordPairingDecision(frame);
    if (frame.type === 'sync_pairings') this.sendPendingPairings(webSocket);
  }

  webSocketClose(webSocket: WebSocket, code: number, reason: string): void {
    // A missing status or lost connection is reported with a receive-only code.
    if (code === 1005 || code === 1006 || code === 1015) webSocket.close();
    else webSocket.close(code, reason);
  }

  webSocketError(webSocket: WebSocket): void {
    webSocket.close(1011, 'Desktop relay error');
  }

  private async register(request: Request): Promise<Response> {
    const body = await this.boundedJson<{
      installationId: string;
      publicKey: string;
      timestamp: number;
      nonce: string;
      signature: string;
    }>(request, 16_384);
    if (!validInstallationId(body.installationId))
      return secureJson({ error: 'invalid_installation' }, 400);
    const message = [
      body.installationId,
      body.timestamp,
      body.nonce,
      body.publicKey,
    ].join('\n');
    if (
      !(await this.validFreshSignature(
        body.publicKey,
        body.signature,
        message,
        body.timestamp,
        body.nonce,
      ))
    )
      return secureJson({ error: 'invalid_signature' }, 401);
    const existing = this.publicKey();
    if (existing && existing !== body.publicKey)
      return secureJson({ error: 'identity_already_registered' }, 409);
    this.ctx.storage.sql.exec(
      'INSERT OR IGNORE INTO installation (id, public_key, created_at) VALUES (1, ?, ?)',
      body.publicKey,
      Date.now(),
    );
    this.audit('identity.register', 'allowed');
    return secureJson({ registered: true });
  }

  private async connectDesktop(request: Request): Promise<Response> {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket')
      return secureJson({ error: 'websocket_required' }, 426);
    const limited = this.limitDesktop('socket');
    if (limited) return limited;
    const publicKey = this.publicKey();
    if (!publicKey)
      return secureJson({ error: 'identity_not_registered' }, 401);
    const installationId = request.headers.get('x-jnbot-installation') ?? '';
    const timestamp = Number(request.headers.get('x-jnbot-timestamp'));
    const nonce = request.headers.get('x-jnbot-nonce') ?? '';
    const signature = request.headers.get('x-jnbot-signature') ?? '';
    const message = [installationId, timestamp, nonce].join('\n');
    if (
      !validInstallationId(installationId) ||
      !(await this.validFreshSignature(
        publicKey,
        signature,
        message,
        timestamp,
        nonce,
      ))
    )
      return secureJson({ error: 'invalid_signature' }, 401);
    // One desktop per installation: a socket left behind by a network switch never closes on its own and would get every request.
    for (const stale of this.ctx.getWebSockets('desktop'))
      stale.close(4001, 'Replaced by a newer connection');
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, ['desktop']);
    server.serializeAttachment({
      role: 'desktop',
      installationId,
      connectedAt: Date.now(),
    } satisfies DesktopAttachment);
    this.sendPendingPairings(server);
    this.audit('desktop.connect', 'allowed');
    return new Response(null, { status: 101, webSocket: client });
  }

  private async startPairing(request: Request): Promise<Response> {
    const body = await this.boundedJson<{
      clientName: string;
      requestHash: string;
      requestedScopes: string[];
    }>(request, 16_384);
    const pairingId = crypto.randomUUID();
    const code = String(
      crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000,
    ).padStart(6, '0');
    const expiresAt = Date.now() + 5 * 60_000;
    const scopes = [...new Set(body.requestedScopes)].slice(0, 20);
    this.ctx.storage.sql.exec(
      `INSERT INTO pairings
       (id, code, client_name, request_hash, requested_scopes, status, expires_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      pairingId,
      code,
      body.clientName.slice(0, 100),
      body.requestHash,
      JSON.stringify(scopes),
      expiresAt,
    );
    const frame = this.pairingFrame({
      id: pairingId,
      code,
      client_name: body.clientName.slice(0, 100),
      request_hash: body.requestHash,
      requested_scopes: JSON.stringify(scopes),
      approved_scopes: null,
      local_client_id: null,
      status: 'pending',
      expires_at: expiresAt,
    });
    for (const socket of this.ctx.getWebSockets('desktop'))
      socket.send(JSON.stringify(frame));
    this.audit('oauth.pairing', 'pending');
    return secureJson({
      pairingId,
      code,
      expiresAt,
      desktopOnline: this.ctx.getWebSockets('desktop').length > 0,
    });
  }

  private pairingStatus(url: URL): Response {
    const pairing = this.pairing(url.searchParams.get('pairingId') ?? '');
    if (!pairing) return secureJson({ error: 'pairing_not_found' }, 404);
    if (pairing.expires_at <= Date.now() && pairing.status === 'pending') {
      this.ctx.storage.sql.exec(
        "UPDATE pairings SET status = 'expired' WHERE id = ?",
        pairing.id,
      );
      pairing.status = 'expired';
    }
    return secureJson({
      status: pairing.status,
      approvedScopes: pairing.approved_scopes
        ? JSON.parse(pairing.approved_scopes)
        : undefined,
      localClientId:
        pairing.status === 'approved' ? pairing.local_client_id : undefined,
      requestHash: pairing.request_hash,
      expiresAt: pairing.expires_at,
    });
  }

  private async forwardMcp(request: Request): Promise<Response> {
    if (!(await this.takeRateToken()))
      return secureJson({ error: 'rate_limited' }, 429);
    const contentLength = Number(request.headers.get('content-length') ?? 0);
    if (contentLength > MAX_BODY_BYTES)
      return secureJson({ error: 'payload_too_large' }, 413);
    const body = await request.text();
    if (new TextEncoder().encode(body).byteLength > MAX_BODY_BYTES)
      return secureJson({ error: 'payload_too_large' }, 413);
    const clientId = request.headers.get('x-jnbot-local-client') ?? '';
    const message = this.jsonRpc(body);
    const cacheKey = await this.discoveryKey(clientId, message, request.headers);
    const sockets = this.ctx.getWebSockets('desktop');
    if (!sockets.length)
      return (
        this.offlineResponse(message, cacheKey) ??
        secureJson({ error: 'desktop_offline' }, 503)
      );
    const id = crypto.randomUUID();
    const frame: RelayFrame = {
      type: 'request',
      id,
      installationId: request.headers.get('x-jnbot-installation') ?? '',
      clientId,
      scopes: JSON.parse(request.headers.get('x-jnbot-scopes') ?? '[]'),
      nonce: crypto.randomUUID(),
      timestamp: Date.now(),
      method: request.method,
      headers: this.safeRequestHeaders(request.headers),
      body,
    };
    return new Promise<Response>((resolve) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        resolve(secureJson({ error: 'desktop_timeout' }, 504));
      }, FORWARD_TIMEOUT_MS);
      this.pending.set(id, { resolve, timeout, cacheKey });
      sockets[sockets.length - 1].send(JSON.stringify(frame));
    });
  }

  private jsonRpc(body: string): JsonRpcMessage | undefined {
    try {
      const message = JSON.parse(body) as unknown;
      return message && typeof message === 'object' && !Array.isArray(message)
        ? (message as JsonRpcMessage)
        : undefined;
    } catch {
      return undefined;
    }
  }

  private async discoveryKey(
    clientId: string,
    message: JsonRpcMessage | undefined,
    headers: Headers,
  ): Promise<string | undefined> {
    if (!message?.method || !CACHED_METHODS.has(message.method) || message.params?.cursor)
      return undefined;
    const version =
      headers.get('mcp-protocol-version') ?? message.params?.protocolVersion ?? '';
    return `${await sha256(clientId)}|${message.method}|${version}`;
  }

  private cacheDiscovery(
    key: string,
    frame: Extract<DesktopFrame, { type: 'response' }>,
  ): void {
    // Streamed replies carry the JSON-RPC message on their last data line.
    const json = frame.headers['content-type']?.includes('text/event-stream')
      ? frame.body
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .pop()
          ?.slice(5)
      : frame.body;
    const result = json ? (this.jsonRpc(json) as { result?: unknown } | undefined) : undefined;
    if (!result || result.result === undefined) return;
    this.ctx.storage.sql.exec(
      `INSERT INTO discovery_cache (key, result, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET result = excluded.result, updated_at = excluded.updated_at`,
      key,
      JSON.stringify(result.result),
      Date.now(),
    );
  }

  /** Keeps a client connected while JNbot is closed; undefined when there is nothing to replay. */
  private offlineResponse(
    message: JsonRpcMessage | undefined,
    cacheKey: string | undefined,
  ): Response | undefined {
    if (!message?.method) return undefined;
    if (message.id === undefined) return new Response(null, { status: 202 });
    const reply = (payload: Record<string, unknown>) =>
      secureJson({ jsonrpc: '2.0', id: message.id, ...payload });
    if (cacheKey) {
      const cached = this.ctx.storage.sql
        .exec<{ result: string }>('SELECT result FROM discovery_cache WHERE key = ?', cacheKey)
        .toArray()[0];
      return cached ? reply({ result: JSON.parse(cached.result) }) : undefined;
    }
    if (message.method === 'ping') return reply({ result: {} });
    if (message.method === 'tools/call')
      return reply({
        result: { content: [{ type: 'text', text: OFFLINE_MESSAGE }], isError: true },
      });
    return reply({ error: { code: -32000, message: OFFLINE_MESSAGE } });
  }

  private async revoke(request: Request): Promise<Response> {
    const body = await this.boundedJson<{ localClientId: string }>(
      request,
      4096,
    );
    const localHash = await sha256(body.localClientId);
    this.ctx.storage.sql.exec(
      'UPDATE grants SET revoked_at = ? WHERE local_client_hash = ?',
      Date.now(),
      localHash,
    );
    this.audit('grant.revoke', 'allowed');
    return secureJson({ revoked: true });
  }

  private async recordPairingDecision(
    frame: Extract<DesktopFrame, { type: 'pairing_decision' }>,
  ): Promise<void> {
    const pairing = this.pairing(frame.pairingId);
    if (
      !pairing ||
      pairing.status !== 'pending' ||
      pairing.expires_at <= Date.now()
    )
      return;
    if (!frame.approved || !frame.localClientId) {
      this.ctx.storage.sql.exec(
        "UPDATE pairings SET status = 'denied' WHERE id = ?",
        frame.pairingId,
      );
      this.audit('oauth.pairing', 'denied');
      return;
    }
    const requested = new Set<string>(JSON.parse(pairing.requested_scopes));
    const scopes = [...new Set(frame.scopes ?? [])].filter((scope) =>
      requested.has(scope),
    );
    this.ctx.storage.sql.exec(
      "UPDATE pairings SET status = 'approved', approved_scopes = ?, local_client_id = ? WHERE id = ?",
      JSON.stringify(scopes),
      frame.localClientId,
      frame.pairingId,
    );
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO grants (client_hash, local_client_hash, scopes, expires_at) VALUES (?, ?, ?, ?)',
      pairing.request_hash,
      await sha256(frame.localClientId),
      JSON.stringify(scopes),
      Date.now() + 30 * 24 * 60 * 60_000,
    );
    this.audit('oauth.pairing', 'allowed');
  }

  private publicKey(): string | undefined {
    return this.ctx.storage.sql
      .exec<{ public_key: string; revoked_at: number | null }>(
        'SELECT public_key, revoked_at FROM installation WHERE id = 1',
      )
      .toArray()
      .find((row) => !row.revoked_at)?.public_key;
  }

  private pairing(id: string): PairingRow | undefined {
    return this.ctx.storage.sql
      .exec<PairingRow>('SELECT * FROM pairings WHERE id = ?', id)
      .toArray()[0];
  }

  private sendPendingPairings(webSocket: WebSocket): void {
    const pending = this.ctx.storage.sql
      .exec<PairingRow>(
        "SELECT * FROM pairings WHERE status = 'pending' AND expires_at > ? ORDER BY expires_at ASC LIMIT 20",
        Date.now(),
      )
      .toArray();
    for (const pairing of pending)
      webSocket.send(JSON.stringify(this.pairingFrame(pairing)));
  }

  private pairingFrame(pairing: PairingRow): RelayFrame {
    return {
      type: 'pairing_request',
      pairingId: pairing.id,
      code: pairing.code,
      clientName: pairing.client_name,
      requestedScopes: JSON.parse(pairing.requested_scopes) as string[],
      expiresAt: pairing.expires_at,
    };
  }

  private async validFreshSignature(
    publicKey: string,
    signature: string,
    message: string,
    timestamp: number,
    nonce: string,
  ): Promise<boolean> {
    if (
      !Number.isFinite(timestamp) ||
      Math.abs(Date.now() - timestamp) > CLOCK_SKEW_MS ||
      nonce.length < 16 ||
      nonce.length > 200
    )
      return false;
    if (!(await verifyEd25519(publicKey, signature, message))) return false;
    const nonceHash = await sha256(nonce);
    // Claim atomically even if two signature checks complete concurrently.
    return this.ctx.storage.sql.exec(
      'INSERT OR IGNORE INTO nonces (nonce_hash, expires_at) VALUES (?, ?) RETURNING nonce_hash',
      nonceHash,
      Date.now() + CLOCK_SKEW_MS * 2,
    ).toArray().length === 1;
  }

  private async boundedJson<T>(request: Request, maxBytes: number): Promise<T> {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes)
      throw new Error('payload_too_large');
    return JSON.parse(text) as T;
  }

  private async takeRateToken(): Promise<boolean> {
    const bucket = Math.floor(Date.now() / 60_000);
    this.ctx.storage.sql.exec(
      'DELETE FROM rate_buckets WHERE bucket < ?',
      bucket - 1,
    );
    const current =
      this.ctx.storage.sql
        .exec<{
          count: number;
        }>('SELECT count FROM rate_buckets WHERE bucket = ?', bucket)
        .toArray()[0]?.count ?? 0;
    if (current >= 120) return false;
    this.ctx.storage.sql.exec(
      `INSERT INTO rate_buckets (bucket, count) VALUES (?, 1)
       ON CONFLICT(bucket) DO UPDATE SET count = count + 1`,
      bucket,
    );
    return true;
  }

  private safeRequestHeaders(headers: Headers): Record<string, string> {
    const result: Record<string, string> = {};
    // Protocol 2026-07-28 (ChatGPT) requires Mcp-Method, Mcp-Name and Mcp-Param-* to match the body.
    const forwarded = new Set([
      'accept',
      'content-type',
      'mcp-protocol-version',
      'mcp-session-id',
      'mcp-method',
      'mcp-name',
    ]);
    let params = 0;
    for (const [name, value] of headers) {
      if (!forwarded.has(name) && !(name.startsWith('mcp-param-') && ++params <= 32))
        continue;
      result[name] = value.slice(0, 1_024);
    }
    return result;
  }

  private safeResponseHeaders(headers: Record<string, string>): Headers {
    const result = new Headers({ 'cache-control': 'no-store' });
    for (const name of ['content-type', 'mcp-session-id']) {
      const value = headers[name];
      if (value) result.set(name, value.slice(0, 1_024));
    }
    return result;
  }

  private audit(event: string, decision: string): void {
    this.ctx.storage.sql.exec(
      'INSERT INTO audit (id, timestamp, event, decision) VALUES (?, ?, ?, ?)',
      crypto.randomUUID(),
      Date.now(),
      event,
      decision,
    );
    // Run on activity only. A sleeping installation needs no recurring alarm.
    const now = Date.now();
    this.nextCleanup ??= this.ctx.storage.kv.get<number>('nextCleanup') ?? 0;
    if (now < this.nextCleanup) return;
    this.ctx.storage.sql.exec('DELETE FROM nonces WHERE expires_at < ?', now);
    this.ctx.storage.sql.exec(
      'DELETE FROM audit WHERE timestamp < ?',
      now - 7 * 24 * 60 * 60_000,
    );
    this.nextCleanup = now + 60 * 60_000;
    this.ctx.storage.kv.put('nextCleanup', this.nextCleanup);
  }
}
