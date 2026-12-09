import McpManager from '../../src/main/src/functions/mcp/McpManager';
import McpMarketplace from '../../src/main/src/functions/mcp/McpMarketplace';

const publisher = (official = false) => ({ name: official ? 'JNbot' : 'Steve', fingerprint: 'f', trusted: official, own: false, official });

const entry = (id: string, kind: string, title: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind,
  revision: 'r1',
  listing: { kind, title, description: `${title} description`, items: [{ name: `${title} item` }], details: [], minAppVersion: '1.0.0', servers: [], publisherName: 'Steve', ...extra },
  publisher: publisher(),
  canInstall: true,
  createdAt: 1,
  updatedAt: Number(id.replace(/\D/g, '')) || 1,
});

const plugin = (pluginId: string, code: string, state = 'new') => ({
  ownerId: 'o', pluginId, revision: 'p1', name: pluginId, state, verification: 'trusted', code,
});

const preview = (overrides: Record<string, unknown> = {}) => ({
  id: 's1',
  kind: 'plugin',
  revision: 'r1',
  meta: { title: 'Auto farm', description: 'Farms', createdAt: '', items: [], minAppVersion: '1.0.0', servers: [] },
  publisher: publisher(true),
  plugins: [plugin('farm', 'x'.repeat(10_000))],
  details: [],
  visibility: 'public',
  status: 'ok',
  reviewed: true,
  canInstall: true,
  ...overrides,
});

function shares(previewValue: Record<string, unknown> = preview()) {
  return {
    marketplace: jest.fn().mockResolvedValue([
      entry('s1', 'plugin', 'Auto farm'),
      entry('s2', 'chain', 'Kit claimer', { servers: ['jartex'] }),
      entry('s3', 'trigger', 'Farm alert', { servers: ['hypixel'] }),
    ]),
    state: () => ({ installed: { s1: { id: 's1' } }, owned: { s2: { id: 's2' } } }),
    preview: jest.fn().mockResolvedValue(previewValue),
    install: jest.fn().mockResolvedValue({ localRef: 'farm' }),
  };
}

describe('MCP marketplace', () => {
  test('searches by words, kind and profile, title matches first', async () => {
    const market = new McpMarketplace(() => shares() as any);
    const farm = await market.search({ query: 'farm' });
    expect(farm.items.map((item) => item.id)).toEqual(['s3', 's1']);
    expect((await market.search({ query: 'auto' })).items[0]).toEqual(expect.objectContaining({ title: 'Auto farm', installed: true, contents: ['Auto farm item'] }));
    expect((await market.search({ profileKey: 'jartex' })).items.map((item) => item.id)).toEqual(['s2', 's1']);
    // The publisher's own items count as installed.
    expect((await market.search({ query: 'kit' })).items[0]).toEqual(expect.objectContaining({ installed: true, yours: true }));
    expect((await market.search({ kind: 'trigger' as any })).total).toBe(1);
    expect((await market.search({ query: 'farm nothing' })).total).toBe(0);
  });

  test('shortens code in an item view; one pluginId returns all of it', async () => {
    const market = new McpMarketplace(() => shares() as any);
    const view = await market.view('s1');
    expect(view.plugins[0].code.length).toBeLessThan(10_000);
    expect(view.plugins[0].codeTruncated).toBeDefined();
    const full = await market.view('s1', undefined, 'farm');
    expect(full.plugins[0].code).toHaveLength(10_000);
    await expect(market.view('s1', undefined, 'other')).rejects.toThrow('no plugin other');
  });

  test('installs reviewed items with default plugin choices', async () => {
    const service = shares(preview({ plugins: [plugin('farm', 'a', 'conflict')] }));
    const prepared = await new McpMarketplace(() => service as any).prepare('s1');
    expect(prepared.needsReview).toBe(true);
    expect(prepared.input.decisions[0]).toEqual(expect.objectContaining({ action: 'keep-both', acceptUnverified: true }));
    await expect(prepared.install()).resolves.toEqual({ installed: 'Auto farm', kind: 'plugin', localRef: 'farm' });
    expect(service.install).toHaveBeenCalledWith(prepared.input);
  });

  test('refuses blocked items and chains without a profile', async () => {
    await expect(new McpMarketplace(() => shares(preview({ canInstall: false })) as any).prepare('s1'))
      .rejects.toThrow('needs JNbot 1.0.0');
    await expect(new McpMarketplace(() => shares(preview({ kind: 'chain' })) as any).prepare('s1'))
      .rejects.toThrow('give profileKey');
  });

  function manager(previewValue: Record<string, unknown>, profiles: '*' | string[] = '*') {
    const instance = Object.create(McpManager.prototype) as any;
    instance.scriptHandler = { settings: { JNdata: { serverList: ['jartex'] } } };
    instance.marketplace = new McpMarketplace(() => shares(previewValue) as any);
    instance.submit = jest.fn((...args: unknown[]) => args);
    const client = { id: 'c', permissions: { profiles, mcp: {} } };
    return { instance, client };
  }

  test('install asks for approval when the item needs a look, and checks the pack per kind', async () => {
    const reviewed = manager(preview());
    const [, tool, pack, target, , , options] = await reviewed.instance.installMarketplaceItem(reviewed.client, { id: 's1' });
    expect([tool, pack, target]).toEqual(['install_marketplace_item', 'plugins', undefined]);
    expect(options).toEqual({ summary: 'Install plugin Auto farm from the marketplace', requireApproval: false });

    const unreviewed = manager(preview({ kind: 'chain', reviewed: false, plugins: [] }));
    const chain = await unreviewed.instance.installMarketplaceItem(unreviewed.client, { id: 's1', profileKey: 'jartex' });
    expect(chain[3]).toEqual({ profileKey: 'jartex', account: 'automations' });
    expect(chain[6].requireApproval).toBe(true);

    const profile = manager(preview({ kind: 'profile', plugins: [] }));
    expect((await profile.instance.installMarketplaceItem(profile.client, { id: 's1' }))[2]).toBe('profiles');
    const limited = manager(preview({ kind: 'profile', plugins: [] }), ['jartex']);
    await expect(limited.instance.installMarketplaceItem(limited.client, { id: 's1' })).rejects.toThrow('permission_denied');
    await expect(limited.instance.installMarketplaceItem(limited.client, { id: 's1', profileKey: 'hypixel' }))
      .rejects.toThrow('permission_denied');
  });
});
