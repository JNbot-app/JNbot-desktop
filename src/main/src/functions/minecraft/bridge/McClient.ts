import type JnbotMcBridgeServer from './JnbotMcBridgeServer';
import type { IMcClient } from '../../../../../common/types/McClientApi';
import {
  MC_CLIENT_METHODS,
  callMcClientMethod,
  waitFor,
} from '../../../../../common/mcClientMethods';

/**
 * Main-process handle of a Minecraft client running the JNbot mod. Each typed
 * method is one request listed in `MC_CLIENT_METHODS`; `request()` sends any
 * other mod method.
 */
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
class McClient {
  constructor(
    private readonly server: JnbotMcBridgeServer,
    readonly id: string,
  ) {}

  /** Accepts `request('mc.foo', params)` and `request({ method, params })`. */
  request<T = unknown>(
    methodOrEnvelope: string | { method: string; params?: unknown },
    params?: unknown,
  ): Promise<T> {
    const envelope =
      typeof methodOrEnvelope === 'string'
        ? { method: methodOrEnvelope, params }
        : methodOrEnvelope;
    return this.server.sendRequest<T>(this.id, envelope.method, envelope.params);
  }

  /** Runs a typed method by name, as the worker bridge asks for it. */
  call(method: string, arg: unknown): Promise<unknown> {
    return callMcClientMethod((rpc, params) => this.request(rpc, params), method, arg);
  }

  waitFor = waitFor;

  /** Events are delivered to workers by `WorkerMcClient`. */
  on(): Promise<() => void> {
    throw new Error('Method not implemented.');
  }
}

interface McClient extends IMcClient {}

for (const method of Object.keys(MC_CLIENT_METHODS))
  Object.defineProperty(McClient.prototype, method, {
    value(this: McClient, arg?: unknown) {
      return this.call(method, arg);
    },
  });

export default McClient;
