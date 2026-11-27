import { AsyncLocalStorage } from 'async_hooks';
import { UiSandbox, type SandboxInput } from '../../src/main/src/functions/uiExtensions/UiSandbox';

// Async context tracking is on in the app (AI requests, Sentry); a vm timeout
// inside async sandbox code used to abort the whole process.
new AsyncLocalStorage().run(true, () => {});

type Output = { op: string; data: any };

/** Run `code` in a sandbox and collect what it sends out. */
function start(code: string) {
  const outputs: Output[] = [];
  const waiters: Array<{ test: (o: Output) => boolean; resolve: (o: Output) => void }> = [];
  const sandbox = new UiSandbox(
    code,
    (op, payload) => {
      const output = { op, data: JSON.parse(payload) };
      outputs.push(output);
      for (const waiter of [...waiters]) {
        if (waiter.test(output)) {
          waiters.splice(waiters.indexOf(waiter), 1);
          waiter.resolve(output);
        }
      }
    },
    () => undefined,
  );
  const next = (test: (o: Output) => boolean) =>
    new Promise<Output>((resolve, reject) => {
      const found = outputs.find(test);
      if (found) {
        outputs.splice(outputs.indexOf(found), 1);
        resolve(found);
        return;
      }
      const timer = setTimeout(() => reject(new Error('timed out')), 3000);
      waiters.push({ test, resolve: (o) => { clearTimeout(timer); outputs.splice(outputs.indexOf(o), 1); resolve(o); } });
    });
  const post = (message: SandboxInput) => sandbox.post(message);
  post({ type: 'init', profile: { id: 'test' }, options: { apiKey: 'k' }, storage: {} });
  return { sandbox, next, post, outputs };
}

const render = (mountId: string) => (o: Output) => o.op === 'render' && o.data.mountId === mountId;

describe('UiSandbox', () => {
  it('renders components with props, keys and handlers', async () => {
    const { sandbox, next, post } = start(`
      module.exports.default = {
        player: ({ username }) => {
          const [count, setCount] = useState(0);
          const options = useOptions();
          return h(Card, { title: username },
            h(Text, { strong: true }, 'Clicks: ', count),
            h(Button, { onClick: () => setCount(count + 1) }, 'Add'),
            h(Text, null, options.apiKey),
          );
        },
      };
    `);
    expect((await next((o) => o.op === 'ready')).data.surfaces).toEqual(['player']);
    post({ type: 'mount', mountId: 'm1', surface: 'player', props: { username: 'Steve' }, platform: 'desktop' });
    const first = (await next(render('m1'))).data.tree;
    expect(first.t).toBe('Card');
    expect(first.p.title).toBe('Steve');
    expect(first.c[0]).toEqual({ t: 'Text', p: { strong: true }, c: ['Clicks: ', '0'] });
    expect(first.c[2].c).toEqual(['k']);
    const handler = first.c[1].p.onClick.$h;
    post({ type: 'event', mountId: 'm1', handler, args: [], requestId: 1 });
    expect((await next((o) => o.op === 'eventDone')).data).toEqual({ requestId: 1 });
    expect((await next(render('m1'))).data.tree.c[0].c).toEqual(['Clicks: ', '1']);
    sandbox.terminate();
  });

  it('dedupes fetches and turns them into host requests', async () => {
    const { sandbox, next, post } = start(`
      function Stats() {
        const { data, loading } = useFetch('https://example.com/a');
        return loading ? h(Loading) : h(Text, null, data.value);
      }
      export default { dashboard: () => h(Stack, null, h(Stats), h(Stats)) };
    `.replace('export default', 'module.exports.default ='));
    await next((o) => o.op === 'ready');
    post({ type: 'mount', mountId: 'd', surface: 'dashboard', props: {}, platform: 'mobile' });
    const request = await next((o) => o.op === 'request');
    expect(request.data.kind).toBe('fetch');
    expect(request.data.payload.url).toBe('https://example.com/a');
    expect((await next(render('d'))).data.tree.c.map((n: any) => n.t)).toEqual(['Loading', 'Loading']);
    post({ type: 'settle', id: request.data.id, result: { ok: true, status: 200, headers: {}, body: '{"value":7}' } });
    expect((await next(render('d'))).data.tree.c).toEqual([
      { t: 'Text', c: ['7'] },
      { t: 'Text', c: ['7'] },
    ]);
    sandbox.terminate();
  });

  it('reports render errors and unknown elements', async () => {
    const { sandbox, next, post } = start(`module.exports.default = { bot: () => h('div') };`);
    await next((o) => o.op === 'ready');
    post({ type: 'mount', mountId: 'b', surface: 'bot', props: {}, platform: 'desktop' });
    expect((await next(render('b'))).data.error).toMatch(/Unknown component <div>/);
    sandbox.terminate();
  });

  it('stops code that never returns', async () => {
    const exited = new Promise<string>((resolve) => {
      const sandbox = new UiSandbox(
        `module.exports.default = { player: () => { while (true) {} } };`,
        (op, payload) => {
          if (op === 'ready') sandbox.post({ type: 'mount', mountId: 'x', surface: 'player', props: {}, platform: 'desktop' });
          if (op === 'fatal') {
            resolve(JSON.parse(payload));
            sandbox.terminate();
          }
        },
        () => undefined,
      );
      sandbox.post({ type: 'init', profile: null, options: {}, storage: {} });
    });
    expect(await exited).toMatch(/too long/);
  });

  it('cannot reach the host realm', async () => {
    const { sandbox, next, post } = start(`
      let escaped = 'no';
      try { escaped = typeof (this.constructor.constructor('return process')()); } catch (e) {}
      try { escaped += typeof require; } catch (e) {}
      module.exports.default = { player: () => h(Text, null, escaped, typeof process) };
    `);
    await next((o) => o.op === 'ready');
    post({ type: 'mount', mountId: 'p', surface: 'player', props: {}, platform: 'desktop' });
    expect((await next(render('p'))).data.tree.c.join('')).toBe('nofunctionundefined');
    sandbox.terminate();
  });

  it.each([
    ['global constructor', 'this.constructor.constructor'],
    ['console', 'console.log.constructor'],
    ['fetch', 'fetch.constructor'],
    ['app', 'app.notify.constructor'],
    ['hook', 'useState.constructor'],
  ])('cannot reach the host Function via the %s', async (_label, path) => {
    const { sandbox, next, post } = start(`
      let result = 'blocked';
      try { result = ${path}('return typeof process')(); } catch (e) { result = e.message; }
      module.exports.default = { player: () => h(Text, null, result) };
    `);
    await next((o) => o.op === 'ready');
    post({ type: 'mount', mountId: 'c', surface: 'player', props: {}, platform: 'desktop' });
    expect((await next(render('c'))).data.tree.c[0]).toMatch(/Code generation from strings disallowed/);
    sandbox.terminate();
  });

  it('stops an endless loop after an await', async () => {
    const { sandbox, next, post } = start(`
      module.exports.default = { player: () => {
        useEffect(() => { (async () => { await null; while (true) {} })(); }, []);
        return h(Text, null, 'hi');
      } };
    `);
    await next((o) => o.op === 'ready');
    post({ type: 'mount', mountId: 'l', surface: 'player', props: {}, platform: 'desktop' });
    expect((await next((o) => o.op === 'fatal')).data).toMatch(/too long/);
    sandbox.terminate();
  });

  it('holds a render until live data arrives', async () => {
    const { sandbox, next, post, outputs } = start(`
      module.exports.default = { dashboard: () => h(Text, null, useBots().length, ' bots') };
    `);
    await next((o) => o.op === 'ready');
    post({ type: 'mount', mountId: 'b', surface: 'dashboard', props: {}, platform: 'desktop' });
    expect((await next((o) => o.op === 'subscribe')).data).toEqual({ topic: 'bots' });
    expect(outputs.some(render('b'))).toBe(false);
    post({ type: 'topic', topic: 'bots', value: [{ username: 'a' }, { username: 'b' }] });
    expect((await next(render('b'))).data.tree.c).toEqual(['2', ' bots']);
    sandbox.terminate();
  });

  it('persists storage writes through the host', async () => {
    const { sandbox, next, post } = start(`
      module.exports.default = { player: () => {
        const [count, setCount] = useStorage('count', 0);
        return h(Button, { onClick: () => setCount((n) => n + 1) }, count);
      } };
    `);
    await next((o) => o.op === 'ready');
    post({ type: 'mount', mountId: 's', surface: 'player', props: {}, platform: 'desktop' });
    const tree = (await next(render('s'))).data.tree;
    post({ type: 'event', mountId: 's', handler: tree.p.onClick.$h, args: [], requestId: 2 });
    expect((await next((o) => o.op === 'storage')).data).toEqual({ key: 'count', value: '1' });
    expect((await next(render('s'))).data.tree.c).toEqual(['1']);
    sandbox.terminate();
  });

  it('reports a missing export', async () => {
    const { sandbox, next } = start(`const x = 1;`);
    expect((await next((o) => o.op === 'fatal')).data).toMatch(/Export at least one view/);
    sandbox.terminate();
  });
});
