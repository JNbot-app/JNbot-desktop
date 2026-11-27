import { Worker } from 'worker_threads';
import { UI_SANDBOX_RUNTIME } from './sandboxRuntime';

/** CPU budget of one call into the sandbox (a render, an event, a timer). */
const CALL_TIMEOUT_MS = 1_000;

/** Messages the host sends into the sandbox (see `__in` in sandboxRuntime). */
export type SandboxInput =
  | { type: 'init'; profile: unknown; options: unknown; storage: Record<string, unknown> }
  | { type: 'mount'; mountId: string; surface: string; props: unknown; platform: string }
  | { type: 'unmount'; mountId: string }
  | { type: 'event'; mountId: string; handler: string; args: unknown[]; requestId: number }
  | { type: 'settle'; id: number; error?: string; result?: unknown }
  | { type: 'topic'; topic: string; value: unknown };

/**
 * Worker body. It owns the vm context; the only function the sandbox can call
 * takes and returns strings, and the host never touches a sandbox object, so
 * no host object (or its Function constructor) leaks into the context. Every
 * entry is wrapped in try/catch inside the context, so anything reaching the
 * host's catch is a timeout or a crash, never a sandbox-made value.
 */
const WORKER = String.raw`
const vm = require('vm');
const { parentPort, workerData } = require('worker_threads');
let dead = false;
const post = (op, data) => parentPort.postMessage({ op, data });
const fatal = (message) => {
  if (dead) return;
  dead = true;
  post('fatal', JSON.stringify(message));
};
const timers = new Map();
const setTimer = (id, ms, repeat) => {
  if (timers.size >= 200 || !Number.isInteger(id)) return;
  const delay = Math.min(Math.max(repeat ? 250 : 0, Number(ms) || 0), 86400000);
  const fire = () => {
    if (!repeat) timers.delete(id);
    deliver({ type: 'timer', id });
  };
  timers.set(id, repeat ? setInterval(fire, delay) : setTimeout(fire, delay));
};
const clearTimer = (id) => {
  const timer = timers.get(id);
  if (!timer) return;
  clearTimeout(timer);
  clearInterval(timer);
  timers.delete(id);
};
const host = (op, payload) => {
  try {
    if (dead || typeof op !== 'string' || typeof payload !== 'string') return undefined;
    if (op === 'timer') {
      const { id, ms, repeat } = JSON.parse(payload);
      setTimer(id, ms, !!repeat);
    } else if (op === 'clearTimer') {
      clearTimer(JSON.parse(payload).id);
    } else {
      post(op, payload);
    }
  } catch {
    /* never let a host error object reach the sandbox */
  }
  return undefined;
};
// A null-prototype global keeps this.constructor inside the context realm,
// where string code generation is disabled.
const sandbox = Object.create(null);
sandbox.__host = host;
const context = vm.createContext(sandbox, {
  name: 'ui-extension',
  codeGeneration: { strings: false, wasm: false },
  microtaskMode: 'afterEvaluate',
});
const exec = (code, filename) => {
  if (dead) return;
  let script;
  try {
    script = new vm.Script(code, { filename });
  } catch (err) {
    fatal(String(err && err.message));
    return;
  }
  try {
    script.runInContext(context, { timeout: workerData.timeout, displayErrors: false });
  } catch {
    fatal('The extension took too long to respond and was stopped.');
  }
};
const deliver = (message) => exec('try { __in(' + JSON.stringify(message) + ') } catch (e) {}', 'host.js');
parentPort.on('message', deliver);
exec(workerData.runtime, 'runtime.js');
exec('try { __load(function (module, exports, require) {\n' + workerData.code + '\n}) } catch (e) {}', 'extension.js');
`;

/**
 * One extension's sandbox: a worker thread running a locked-down vm context.
 * A worker (instead of a vm in the main thread) keeps a runaway extension from
 * ever blocking the app, caps its memory, and can always be terminated.
 */
export class UiSandbox {
  private readonly worker: Worker;
  private exited = false;

  constructor(
    code: string,
    onOutput: (op: string, payload: string) => void,
    onExit: (error: string) => void,
  ) {
    this.worker = new Worker(WORKER, {
      eval: true,
      workerData: { code, runtime: UI_SANDBOX_RUNTIME, timeout: CALL_TIMEOUT_MS },
      resourceLimits: {
        maxOldGenerationSizeMb: 64,
        maxYoungGenerationSizeMb: 16,
        stackSizeMb: 4,
      },
      // Extensions get no access to the app's environment.
      env: {},
      stdout: true,
      stderr: true,
    });
    // An idle extension never keeps the process alive.
    this.worker.unref();
    this.worker.on('message', (message: { op?: unknown; data?: unknown }) => {
      if (typeof message?.op === 'string' && typeof message.data === 'string')
        onOutput(message.op, message.data);
    });
    const exit = (error: string) => {
      if (this.exited) return;
      this.exited = true;
      onExit(error);
    };
    this.worker.on('error', (error) =>
      exit(
        /ERR_WORKER_OUT_OF_MEMORY/.test(String((error as { code?: string }).code))
          ? 'The extension used too much memory and was stopped.'
          : error.message,
      ),
    );
    this.worker.on('exit', () => exit('The extension stopped.'));
  }

  post(message: SandboxInput) {
    if (!this.exited) this.worker.postMessage(message);
  }

  terminate() {
    this.exited = true;
    void this.worker.terminate();
  }
}
