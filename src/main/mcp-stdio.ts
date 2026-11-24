import fs from 'node:fs';
import readline from 'node:readline';

type RuntimeDiscovery = { endpoint: string; pid: number; startedAt: number };
type JsonRpcMessage = {
  id?: string | number | null;
  method?: string;
  params?: { name?: string; cursor?: string; _meta?: Record<string, unknown> };
};

/** Replayed while JNbot is closed, so the assistant stays connected; tool calls explain why they fail. */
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
const cachePath = process.env.JNBOT_MCP_RUNTIME
  ? `${process.env.JNBOT_MCP_RUNTIME}.cache.json`
  : undefined;

function readCache(): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(cachePath!, 'utf8'));
  } catch {
    return {};
  }
}

function cacheKey(message: JsonRpcMessage): string | undefined {
  return message.method && CACHED_METHODS.has(message.method) && !message.params?.cursor
    ? message.method
    : undefined;
}

function remember(message: JsonRpcMessage, reply: string): void {
  const key = cacheKey(message);
  if (!key || !cachePath) return;
  try {
    const result = (JSON.parse(reply) as { result?: unknown }).result;
    if (result === undefined) return;
    fs.writeFileSync(cachePath, JSON.stringify({ ...readCache(), [key]: result }), { mode: 0o600 });
  } catch {}
}

function offlineReply(message: JsonRpcMessage): unknown {
  if (message.id === undefined) return undefined;
  const reply = (payload: Record<string, unknown>) => ({ jsonrpc: '2.0', id: message.id, ...payload });
  const key = cacheKey(message);
  if (key) {
    const result = readCache()[key];
    return result === undefined
      ? reply({ error: { code: -32000, message: OFFLINE_MESSAGE } })
      : reply({ result });
  }
  if (message.method === 'ping') return reply({ result: {} });
  if (message.method === 'tools/call')
    return reply({ result: { content: [{ type: 'text', text: OFFLINE_MESSAGE }], isError: true } });
  return reply({ error: { code: -32000, message: OFFLINE_MESSAGE } });
}

function endpoint(): string {
  if (process.env.JNBOT_MCP_ENDPOINT) return process.env.JNBOT_MCP_ENDPOINT;
  const runtimePath = process.env.JNBOT_MCP_RUNTIME;
  if (!runtimePath) throw new Error('JNBOT_MCP_RUNTIME is required.');
  const runtime = JSON.parse(
    fs.readFileSync(runtimePath, 'utf8'),
  ) as RuntimeDiscovery;
  if (!runtime.endpoint?.startsWith('http://127.0.0.1:'))
    throw new Error('JNbot MCP is not running locally.');
  return runtime.endpoint;
}

async function forward(request: JsonRpcMessage): Promise<void> {
  const token = process.env.JNBOT_MCP_TOKEN;
  if (!token) throw new Error('JNBOT_MCP_TOKEN is required.');
  const meta = request.params?._meta;
  const protocolVersion =
    typeof meta?.['io.modelcontextprotocol/protocolVersion'] === 'string'
      ? meta['io.modelcontextprotocol/protocolVersion']
      : undefined;
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  if (protocolVersion) {
    headers['mcp-protocol-version'] = protocolVersion;
    if (request.method) headers['mcp-method'] = request.method;
    if (request.params?.name) headers['mcp-name'] = request.params.name;
  }
  const response = await fetch(endpoint(), {
    method: 'POST',
    headers,
    body: JSON.stringify(request),
  });
  const body = await response.text();
  if (!response.ok) {
    // JNbot answered, so report its error instead of the offline reply.
    process.stderr.write(`JNbot MCP returned ${response.status}: ${body}\n`);
    if (request.id !== undefined)
      process.stdout.write(`${JSON.stringify({
        jsonrpc: '2.0',
        id: request.id,
        error: { code: -32000, message: `JNbot returned ${response.status}.` },
      })}\n`);
    return;
  }
  const replies = response.headers.get('content-type')?.includes('text/event-stream')
    ? body.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim())
    : [body.trim()];
  for (const reply of replies) {
    if (!reply) continue;
    remember(request, reply);
    process.stdout.write(`${reply}\n`);
  }
}

const input = readline.createInterface({
  input: process.stdin,
  terminal: false,
});
let queue = Promise.resolve();
input.on('line', (line) => {
  if (!line.trim()) return;
  let message: JsonRpcMessage;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  queue = queue
    .then(() => forward(message))
    .catch((error) => {
      process.stderr.write(
        `${error instanceof Error ? error.message : String(error)}\n`,
      );
      // JNbot is closed or restarting: answer anyway so the assistant stays connected.
      const reply = offlineReply(message);
      if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
    });
});
