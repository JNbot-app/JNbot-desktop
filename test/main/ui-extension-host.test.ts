import { EventEmitter } from 'events';
import { transformSync } from 'esbuild';

const sent: Array<{ event: string; to: unknown; data: any }> = [];
const unregister: Array<(address: number) => void> = [];

jest.mock('../../src/main/src/messaging', () => ({
  backendMessaging: {
    messenger: { send: (event: string, to: unknown, data: unknown) => sent.push({ event, to, data }) },
    router: { onUnregister: (fn: (address: number) => void) => unregister.push(fn) },
  },
}));
// The app compiles with esbuild-wasm; the test uses the native build.
jest.mock('../../src/main/src/functions/transpile', () => ({
  toExtensionJs: async (code: string) =>
    transformSync(code, { loader: 'jsx', format: 'cjs', jsxFactory: 'h', jsxFragment: 'Fragment' }).code,
}));

// eslint-disable-next-line import/first
import { UiExtensionHost } from '../../src/main/src/functions/uiExtensions/UiExtensionHost';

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

function createHost(permissions = true) {
  const scriptHandler = Object.assign(new EventEmitter(), {
    getRuntimeByKey: () => ({ profileId: 1, activeBots: { toArray: () => [] }, activeScripts: { toObject: () => ({}) } }),
    runByPluginId: jest.fn(async () => true),
  });
  const settings = Object.assign(new EventEmitter(), {
    JNdata: {
      data: { pika: { name: 'Pika', profileUiAction: { id: 'ui', pluginId: 'ext', source: { kind: 'plugin', pluginId: 'ext' } } } },
      servers: {},
    },
    profiles: {
      scripts: {
        resolve: async () => ({ info: { pluginId: 'ext', name: 'Ext', language: 'js', config: [] }, code: { code: CODE } }),
      },
    },
    getProfileSettings: () => ({ scripts: {} }),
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
    { toList: () => [], readPluginInfo: () => null } as never,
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
    expect(await host.surfaces('pika', ADDRESS)).toEqual({ pluginId: 'ext', surfaces: ['player'] });
    expect(await host.mount({ mountId: 'm', profileKey: 'pika', surface: 'player', props: { username: 'Steve' }, platform: 'desktop' }, ADDRESS)).toEqual({ ok: true });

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
    await host.mount({ mountId: 'n', profileKey: 'pika', surface: 'player', props: { username: 'Alex' }, platform: 'mobile' }, 3 as never);
    const tree = await lastTree('n', (t) => textOf(t).startsWith('effect'));
    expect(await host.event({ mountId: 'n', handler: tree.c[1].p.onClick.$h }, 3 as never)).toEqual({
      error: 'This device may not run plugins.',
    });
    expect(scriptHandler.runByPluginId).not.toHaveBeenCalled();
    unregister.forEach((fn) => fn(3));
  });

  it('reports a profile without an extension', async () => {
    const { host } = createHost();
    expect(await host.mount({ mountId: 'x', profileKey: 'other', surface: 'player', platform: 'desktop' }, 1 as never)).toEqual({ ok: false, reason: 'none' });
  });
});
