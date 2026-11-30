import { EventEmitter } from 'events';
import { transformSync } from 'esbuild';

const sent: Array<{ event: string; to: unknown; data: any }> = [];
const unregister: Array<(address: number) => void> = [];
const subs = new Map<string, (data: unknown) => void>();
const fetches: string[] = [];

jest.mock('../../src/main/src/messaging', () => ({
  backendMessaging: {
    messenger: {
      send: (event: string, to: unknown, data: unknown) => sent.push({ event, to, data }),
      sub: (event: string, address: number, handler: (data: unknown) => void) => {
        subs.set(`${event}@${address}`, handler);
        return () => subs.delete(`${event}@${address}`);
      },
    },
    router: { onUnregister: (fn: (address: number) => void) => unregister.push(fn) },
  },
}));
jest.mock('../../src/main/src/functions/uiExtensions/secureFetch', () => ({
  ...jest.requireActual('../../src/main/src/functions/uiExtensions/secureFetch'),
  secureFetch: async (request: { url: string }) => {
    fetches.push(request.url);
    return { ok: true, status: 200, url: request.url, headers: {}, body: JSON.stringify({ wins: fetches.length }) };
  },
}));
// The app compiles with esbuild-wasm; the test uses the native build.
jest.mock('../../src/main/src/functions/transpile', () => ({
  toExtensionJs: async (code: string) =>
    transformSync(code, { loader: 'jsx', format: 'cjs', jsxFactory: 'h', jsxFragment: 'Fragment' }).code,
}));

// eslint-disable-next-line import/first
import { UiExtensionHost, checkExtension } from '../../src/main/src/functions/uiExtensions/UiExtensionHost';

const CODE = `
function Player({ username }) {
  useEffect(() => {
    app.runPlugin('miner').catch((error) => setStatus('effect: ' + error.message));
  }, []);
  const [status, setStatus] = useState('idle');
  return (
    <Stack>
      <Text>{status}</Text>
      <Button onClick={async () => { await app.runPlugin('miner'); setStatus('started for ' + username); }}>Run</Button>
    </Stack>
  );
}
export default { player: Player };
`;

function createHost(
  permissions = true,
  code: string | Record<string, string> = CODE,
  bots: unknown[] = [],
  { pluginData = {}, library = [] as unknown[] } = {},
) {
  const sources = typeof code === 'string' ? { ext: code } : code;
  const scriptHandler = Object.assign(new EventEmitter(), {
    getRuntimeByKey: () => ({ profileId: 1, activeBots: { toArray: () => bots }, activeScripts: { toObject: () => ({}) } }),
    runByPluginId: jest.fn(async () => true),
  });
  const settings = Object.assign(new EventEmitter(), {
    JNdata: {
      data: { pika: { name: 'Pika', profileUiActions: [{ id: 'ui', pluginId: 'ext', source: { kind: 'plugin', pluginId: 'ext' } }] } },
      servers: {},
    },
    profiles: {
      scripts: {
        resolve: async ({ pluginId }: { pluginId: string }) => ({
          info: { pluginId, name: pluginId === 'ext' ? 'Ext' : pluginId, language: 'js', config: [], network: ['api.example.com'] },
          code: { code: sources[pluginId as keyof typeof sources] },
        }),
      },
    },
    getProfileSettings: () => ({ scripts: {}, pluginData, reminders: [] }),
    getAltsWithDataForProfile: () => [],
  });
  const access = {
    assertProfile: jest.fn(),
    assertClientAction: jest.fn(),
    hasPermission: jest.fn(() => permissions),
  };
  const host = new UiExtensionHost(
    scriptHandler as never,
    settings as never,
    { toList: () => library, readPluginInfo: () => null } as never,
    access as never,
  );
  return { host, scriptHandler, access };
}

const lastTree = async (mountId: string, match: (tree: any) => boolean) => {
  for (let i = 0; i < 100; i++) {
    const render = [...sent].reverse().find((s) => s.event === 'ui-ext:render' && s.data.mountId === mountId);
    if (render?.data.tree && match(render.data.tree)) return render.data.tree;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('no matching render');
};
const textOf = (tree: any) => tree.c[0].c[0];

describe('UiExtensionHost', () => {
  jest.setTimeout(15000);
  beforeEach(() => sent.splice(0));

  it('only runs plugins from a click, as the clicking device', async () => {
    const { host, scriptHandler, access } = createHost();
    const ADDRESS = 7 as never;
    expect(await host.surfaces('pika', ADDRESS)).toEqual({ extensions: [{ pluginId: 'ext', title: 'Ext', surfaces: ['player'] }] });
    expect(await host.mount({ mountId: 'm', profileKey: 'pika', pluginId: 'ext', surface: 'player', props: { username: 'Steve' }, platform: 'desktop' }, ADDRESS)).toEqual({ ok: true });

    // The effect tried to start a plugin without a click.
    const refused = await lastTree('m', (tree) => textOf(tree).startsWith('effect'));
    expect(textOf(refused)).toBe('effect: This only works from something the user clicks.');
    expect(scriptHandler.runByPluginId).not.toHaveBeenCalled();

    const handler = refused.c[1].p.onClick.$h;
    expect(await host.event({ mountId: 'm', handler }, ADDRESS)).toEqual({});
    expect(scriptHandler.runByPluginId).toHaveBeenCalledWith(1, 'miner', {});
    expect(access.hasPermission).toHaveBeenCalledWith(ADDRESS, expect.any(Number));
    expect(textOf(await lastTree('m', (tree) => textOf(tree).startsWith('started')))).toBe('started for Steve');

    // Another device cannot click this view.
    expect(await host.event({ mountId: 'm', handler }, 8 as never)).toEqual({});
    expect(scriptHandler.runByPluginId).toHaveBeenCalledTimes(1);
    unregister.forEach((fn) => fn(7));
  });

  it('refuses actions the device has no permission for', async () => {
    const { host, scriptHandler } = createHost(false);
    await host.mount({ mountId: 'n', profileKey: 'pika', pluginId: 'ext', surface: 'player', props: { username: 'Alex' }, platform: 'mobile' }, 3 as never);
    const tree = await lastTree('n', (t) => textOf(t).startsWith('effect'));
    expect(await host.event({ mountId: 'n', handler: tree.c[1].p.onClick.$h }, 3 as never)).toEqual({
      error: 'This device may not run plugins.',
    });
    expect(scriptHandler.runByPluginId).not.toHaveBeenCalled();
    unregister.forEach((fn) => fn(3));
  });

  it('delivers bot events to useBotEvent', async () => {
    const code = `
      function Bot({ username }) {
        const [lines, setLines] = useState([]);
        useBotEvent('chat', (event) => setLines((all) => [...all, event.bot + ': ' + event.message]), { bot: username });
        return <Text>{lines.join(' | ') || 'quiet'}</Text>;
      }
      export default { bot: Bot };
    `;
    const bots = [{ botId: 4, username: 'Steve', status: 'connected', MESSAGE_ADDRESS: 99 }];
    const { host } = createHost(true, code, bots);
    await host.mount({ mountId: 'b', profileKey: 'pika', pluginId: 'ext', surface: 'bot', props: { username: 'Steve', botId: 4 }, platform: 'desktop' }, 5 as never);
    await lastTree('b', (tree) => tree.c[0] === 'quiet');
    for (let i = 0; i < 50 && !subs.has('chat@99'); i++) await new Promise((resolve) => setTimeout(resolve, 20));
    subs.get('chat@99')!({ message: 'hello' });
    subs.get('chat@99')!({ messages: ['ignored snapshot'] });
    expect((await lastTree('b', (tree) => tree.c[0] !== 'quiet')).c[0]).toBe('Steve: hello');
    host.unmount({ mountId: 'b' }, 5 as never);
    unregister.forEach((fn) => fn(5));
  });

  it('answers useFetch from the cache after the extension was unloaded', async () => {
    const code = `
      function Player() {
        const { data } = useFetch('https://api.example.com/stats', { staleTime: 60000 });
        return <Text>{data ? 'wins ' + data.wins : 'loading'}</Text>;
      }
      export default { player: Player };
    `;
    fetches.splice(0);
    const { host } = createHost(true, code);
    await host.mount({ mountId: 'f1', profileKey: 'pika', pluginId: 'ext', surface: 'player', props: { username: 'A' }, platform: 'desktop' }, 6 as never);
    expect((await lastTree('f1', (tree) => tree.c[0] !== 'loading')).c[0]).toBe('wins 1');
    host.unmount({ mountId: 'f1' }, 6 as never);
    (host as any).runtimes.get('pika\0ext').dispose();
    await host.mount({ mountId: 'f2', profileKey: 'pika', pluginId: 'ext', surface: 'player', props: { username: 'A' }, platform: 'desktop' }, 6 as never);
    expect((await lastTree('f2', (tree) => tree.c[0] !== 'loading')).c[0]).toBe('wins 1');
    expect(fetches).toHaveLength(1);
    unregister.forEach((fn) => fn(6));
  });

  it('checks that every view renders', async () => {
    const good = await checkExtension(CODE, 'js', { render: true });
    expect(good).toEqual({ views: ['player'], errors: [] });
    const bad = await checkExtension('export default { dashboard: () => <Nope /> }', 'js', { render: true });
    expect(bad.views).toEqual(['dashboard']);
    expect(bad.errors[0]).toMatch(/^dashboard: Nope is not defined/);
    expect((await checkExtension('export default {}', 'js')).errors[0]).toMatch(/Export at least one view/);
  });

  it('adds library extensions only once turned on, under their own title', async () => {
    const votes = `
      export default defineExtension({
        title: 'Votes',
        dashboard: () => <Text>{useCooldowns().length + ' cooldowns'}</Text>,
      });
    `;
    const library = [{ pluginId: 'votes', name: 'Vote sites', scriptType: 'profileUi' }];
    const off = createHost(true, { ext: CODE, votes }, [], { library });
    expect((await off.host.surfaces('pika', 2 as never)).extensions.map((e) => e.pluginId)).toEqual(['ext']);
    expect(await off.host.mount({ mountId: 'v0', profileKey: 'pika', pluginId: 'votes', surface: 'dashboard', platform: 'desktop' }, 2 as never)).toEqual({ ok: false, reason: 'none' });

    const on = createHost(true, { ext: CODE, votes }, [], { library, pluginData: { votes: { extension: true }, ext: { extension: false } } });
    expect(await on.host.surfaces('pika', 2 as never)).toEqual({ extensions: [{ pluginId: 'votes', title: 'Votes', surfaces: ['dashboard'] }] });
    await on.host.mount({ mountId: 'v1', profileKey: 'pika', pluginId: 'votes', surface: 'dashboard', platform: 'desktop' }, 2 as never);
    expect((await lastTree('v1', (tree) => typeof tree.c?.[0] === 'string')).c[0]).toBe('0 cooldowns');
    unregister.forEach((fn) => fn(2));
  });

  it('reports a profile without an extension', async () => {
    const { host } = createHost();
    expect(await host.mount({ mountId: 'x', profileKey: 'other', pluginId: 'ext', surface: 'player', platform: 'desktop' }, 1 as never)).toEqual({ ok: false, reason: 'none' });
  });
});
