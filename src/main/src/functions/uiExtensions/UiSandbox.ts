import { Worker } from 'worker_threads';
import { UI_SANDBOX_RUNTIME } from './sandboxRuntime';

/** CPU budget of one call into the sandbox (a render, an event, a timer). */
const CALL_TIMEOUT_MS = 1_000;
/** In the browser there is no per-call timeout: a worker that stops answering this long is stopped. */
const BROWSER_STALL_MS = 5_000;

/** Messages the host sends into the sandbox (see `__in` in sandboxRuntime). */
export type SandboxInput =
  | { type: 'init'; profile: unknown; options: unknown; storage: Record<string, unknown> }
  | { type: 'mount'; mountId: string; surface: string; props: unknown; platform: string }
  | { type: 'unmount'; mountId: string }
  | { type: 'event'; mountId: string; handler: string; args: unknown[]; requestId: number }
  | { type: 'settle'; id: number; error?: string; result?: unknown }
  | { type: 'topic'; topic: string; value: unknown }
  | { type: 'botEvents'; events: unknown[] }
  | { type: 'botStream'; bot: string; channel: string; value: unknown }
  | { type: 'pluginData'; pluginId: string; snapshot?: Record<string, unknown>; patch?: Record<string, unknown>; deleted?: string[]; clear?: boolean };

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
 * Browser version (JNbot web), where there is no `vm`: the extension gets a
 * Web Worker of its own. Before any extension code runs, the worker deletes
 * every global that is not part of the JavaScript language itself (network,
 * storage, workers, `importScripts`, ...) and keeps private copies of the few
 * it needs to talk to the host. It starts from a `data:` URL where the browser
 * allows it, which also gives it an opaque origin without access to the app's
 * storage. A worker that stops sending heartbeats is terminated.
 */
const BROWSER_WORKER = String.raw`(() => {
  'use strict';
  const g = self;
  const post = g.postMessage.bind(g);
  const listen = g.addEventListener.bind(g);
  const evaluate = g.eval;
  const setT = g.setTimeout.bind(g);
  const clearT = g.clearTimeout.bind(g);
  const setI = g.setInterval.bind(g);
  const clearI = g.clearInterval.bind(g);
  const parse = JSON.parse;
  let dead = false;
  const send = (op, data) => post({ op, data });
  const fatal = (message) => {
    if (dead) return;
    dead = true;
    send('fatal', JSON.stringify(message));
  };
  const timers = new Map();
  const setTimer = (id, ms, repeat) => {
    if (timers.size >= 200 || !Number.isInteger(id)) return;
    const delay = Math.min(Math.max(repeat ? 250 : 0, Number(ms) || 0), 86400000);
    const fire = () => {
      if (!repeat) timers.delete(id);
      deliver({ type: 'timer', id });
    };
    timers.set(id, repeat ? setI(fire, delay) : setT(fire, delay));
  };
  const clearTimer = (id) => {
    const timer = timers.get(id);
    if (timer === undefined) return;
    clearT(timer);
    clearI(timer);
    timers.delete(id);
  };
  g.__host = (op, payload) => {
    try {
      if (dead || typeof op !== 'string' || typeof payload !== 'string') return undefined;
      if (op === 'timer') {
        const { id, ms, repeat } = parse(payload);
        setTimer(id, ms, !!repeat);
      } else if (op === 'clearTimer') {
        clearTimer(parse(payload).id);
      } else {
        send(op, payload);
      }
    } catch (e) {}
    return undefined;
  };

  const KEEP = new Set(['globalThis', '__host', 'Object', 'Function', 'Array', 'Number', 'Boolean', 'String', 'Symbol',
    'BigInt', 'Date', 'Promise', 'RegExp', 'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError',
    'SyntaxError', 'TypeError', 'URIError', 'JSON', 'Math', 'Intl', 'Reflect', 'Proxy', 'Map', 'Set', 'WeakMap',
    'WeakSet', 'WeakRef', 'FinalizationRegistry', 'Iterator', 'ArrayBuffer', 'DataView', 'Int8Array', 'Uint8Array',
    'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array',
    'BigInt64Array', 'BigUint64Array', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'NaN', 'Infinity', 'undefined',
    'encodeURI', 'encodeURIComponent', 'decodeURI', 'decodeURIComponent', 'escape', 'unescape', 'queueMicrotask',
    'structuredClone', 'atob', 'btoa', 'TextEncoder', 'TextDecoder', 'URL', 'URLSearchParams']);
  for (let o = g; o && o !== Object.prototype; o = Object.getPrototypeOf(o))
    for (const key of Reflect.ownKeys(o))
      if (!KEEP.has(key)) {
        try {
          delete o[key];
        } catch (e) {}
      }
  // Fail closed if the browser kept anything that reaches outside.
  const left = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'importScripts', 'indexedDB',
    'caches', 'Worker', 'SharedWorker', 'BroadcastChannel', 'navigator', 'postMessage', 'Blob', 'WebAssembly']
    .filter((name) => typeof g[name] !== 'undefined');

  let input = null;
  const deliver = (message) => {
    if (dead || !input) return;
    try {
      input(message);
    } catch (e) {}
  };
  const run = (code) => {
    try {
      evaluate(code);
      return true;
    } catch (err) {
      fatal(String(err && err.message));
      return false;
    }
  };
  listen('message', (event) => {
    const data = event.data;
    if (input || dead) {
      if (typeof data === 'string') deliver(parse(data));
      return;
    }
    if (left.length) return fatal('This browser cannot isolate extensions (' + left.join(', ') + ' is still available).');
    if (!run(data.runtime)) return;
    input = g.__in;
    run('try { __load(function (module, exports, require) {\n' + data.code + '\n}) } catch (e) {}');
  });
  setI(() => send('beat', ''), 500);
})();`;

interface SandboxWorker {
  post(message: SandboxInput): void;
  terminate(): void;
}

type Output = (op: string, payload: string) => void;

function nodeWorker(code: string, onOutput: Output, exit: (error: string) => void): SandboxWorker {
  const worker = new Worker(WORKER, {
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
  worker.unref();
  worker.on('message', (message: { op?: unknown; data?: unknown }) => {
    if (typeof message?.op === 'string' && typeof message.data === 'string') onOutput(message.op, message.data);
  });
  worker.on('error', (error) =>
    exit(
      /ERR_WORKER_OUT_OF_MEMORY/.test(String((error as { code?: string }).code))
        ? 'The extension used too much memory and was stopped.'
        : error.message,
    ),
  );
  worker.on('exit', () => exit('The extension stopped.'));
  return {
    post: (message) => worker.postMessage(message),
    terminate: () => void worker.terminate(),
  };
}

function browserWorker(code: string, onOutput: Output, exit: (error: string) => void): SandboxWorker {
  const BrowserWorker = (globalThis as { Worker?: typeof globalThis.Worker }).Worker;
  if (!BrowserWorker) throw new Error('This browser cannot run Profile UI extensions.');
  let worker: globalThis.Worker;
  try {
    worker = new BrowserWorker(`data:text/javascript,${encodeURIComponent(BROWSER_WORKER)}`);
  } catch {
    worker = new BrowserWorker(URL.createObjectURL(new Blob([BROWSER_WORKER], { type: 'text/javascript' })));
  }
  let lastBeat = Date.now();
  const watchdog = setInterval(() => {
    if (Date.now() - lastBeat > BROWSER_STALL_MS) {
      stop();
      exit('The extension took too long to respond and was stopped.');
    }
  }, 1000);
  const stop = () => {
    clearInterval(watchdog);
    worker.terminate();
  };
  worker.onmessage = (event: MessageEvent<{ op?: unknown; data?: unknown }>) => {
    lastBeat = Date.now();
    const { op, data } = event.data ?? {};
    if (op !== 'beat' && typeof op === 'string' && typeof data === 'string') onOutput(op, data);
  };
  worker.onerror = (event) => {
    event.preventDefault();
    stop();
    exit(event.message || 'The extension stopped.');
  };
  worker.postMessage({ runtime: UI_SANDBOX_RUNTIME, code });
  return {
    post: (message) => worker.postMessage(JSON.stringify(message)),
    terminate: stop,
  };
}

/**
 * One extension's sandbox: a worker thread running a locked-down vm context
 * (a locked-down Web Worker in the browser). A worker, instead of a vm in the
 * main thread, keeps a runaway extension from ever blocking the app, caps its
 * memory, and can always be terminated.
 */
export class UiSandbox {
  private readonly worker: SandboxWorker;
  private exited = false;

  constructor(code: string, onOutput: Output, onExit: (error: string) => void) {
    const exit = (error: string) => {
      if (this.exited) return;
      this.exited = true;
      onExit(error);
    };
    const start = (process as unknown as { browser?: boolean }).browser ? browserWorker : nodeWorker;
    this.worker = start(code, onOutput, exit);
  }

  post(message: SandboxInput) {
    if (!this.exited) this.worker.post(message);
  }

  terminate() {
    this.exited = true;
    this.worker.terminate();
  }
}
