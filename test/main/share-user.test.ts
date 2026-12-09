import { gunzipSync, gzipSync } from 'zlib';
import { createHash } from 'crypto';
import {
  MARKET_REFRESH_INTERVAL,
  SHARE_UPDATE_CHECK_INTERVAL,
  previewBlocked,
  previewNeedsCheck,
  shareDeepLink,
  shareInstallKey,
  shareUpdateAvailable,
  shareUrl,
} from '../../src/common/share';
import { cleanupUserData } from './helpers';
import { ShareWorld, decisionsFor, type Device } from './shareWorld';

let world: ShareWorld;
let alice: Device;
let bob: Device;
let reviewer: Device;

beforeEach(() => {
  world = new ShareWorld();
  alice = world.device('Alice');
  bob = world.device('Bob');
  reviewer = world.device('JNbot', { reviewer: true });
});
afterEach(() => world.close());
afterAll(cleanupUserData);

const installs = (id: string) => world.row('SELECT installs FROM shares WHERE id = ?', id)!.installs;

async function publish(visibility: 'link' | 'public' = 'link', code = 'console.log("v1")') {
  await alice.writePlugin('autofarm', code, { description: 'Farms for you', scriptType: 'action' });
  const owned = await alice.shares.create({ kind: 'plugin', ref: 'autofarm', visibility });
  if (visibility === 'public') await reviewer.approve(owned.id);
  return owned;
}

async function publishUpdate(id: string, code: string) {
  await alice.writePlugin('autofarm', code, { description: 'Farms for you', scriptType: 'action' });
  const owned = await alice.shares.update(id);
  if (owned.visibility === 'public') await reviewer.approve(id);
  return owned;
}

const installedOn = (device: Device, id: string) => device.shares.state().installed[id];

describe('opening a share link', () => {
  test('previews web/deep/bare links and rejects invalid or missing ones', async () => {
    const { id } = await publish();
    for (const link of [shareUrl(id), `${shareUrl(id)}/`, shareDeepLink(id), `  ${id}\n`]) {
      const preview = await bob.shares.preview(link);
      expect(preview).toMatchObject({
        id,
        kind: 'plugin',
        visibility: 'link',
        reviewed: false,
        canInstall: true,
        publisher: { name: 'Alice', trusted: false, own: false, official: false },
        plugins: [{ pluginId: 'autofarm', state: 'new', verification: 'valid-untrusted', code: 'console.log("v1")' }],
      });
    }
    await expect(bob.shares.preview('https://example.com/nope')).rejects.toThrow('not a valid JNbot share link');
    await expect(bob.shares.preview('')).rejects.toThrow('not a valid JNbot share link');
    await expect(bob.shares.preview('AAAAAAAAAA')).rejects.toMatchObject({ status: 404, message: 'Share not found' });
  });

  test('an unknown publisher needs a closer look until trusted', async () => {
    const { id } = await publish();
    expect(previewNeedsCheck(await bob.shares.preview(id))).toBe(true);
    await bob.install(id, { trustPublisher: true });
    expect((await bob.shares.preview(id)).publisher.trusted).toBe(true);
  });
});

describe('installing', () => {
  test('installs once, forgets when deleted locally, and blocks self-install', async () => {
    const { id, revision } = await publish();
    await expect(alice.shares.install({ id, decisions: [] })).rejects.toThrow('You published this');

    const { localRef, state } = await bob.install(id);
    await bob.install(id); // idempotent
    await world.settled(bob);
    expect(localRef).toBe('autofarm');
    expect(bob.code('autofarm')).toBe('console.log("v1")');
    expect(state.installed[id]).toMatchObject({ kind: 'plugin', revision, ownerName: 'Alice', listed: false });
    expect(installs(id)).toBe(1);

    await bob.macros.delete('autofarm');
    bob.macros.invalidateLocalCache();
    expect(installedOn(bob, id)).toBeUndefined();
    await bob.install(id);
    await world.settled(bob);
    expect(installs(id)).toBe(2);
  });

  test('replacing overwrites local plugin and tracks updates; skipping installs nothing', async () => {
    const { id } = await publish();
    await bob.writePlugin('autofarm', 'console.log("mine")');
    await expect(bob.install(id, { action: 'skip' })).rejects.toThrow();
    expect(bob.code('autofarm')).toBe('console.log("mine")');

    const { preview, localRef } = await bob.install(id, { action: 'replace' });
    expect(preview.plugins[0].state).toBe('conflict');
    expect(localRef).toBe('autofarm');
    expect(bob.code('autofarm')).toBe('console.log("v1")');

    await publishUpdate(id, 'console.log("v2")');
    await bob.shares.checkShare(id);
    expect((await bob.install(id)).localRef).toBe('autofarm');
    expect(bob.code('autofarm')).toBe('console.log("v2")');
  });

  test('blocks install when app version is too old', async () => {
    const { id } = await publish();
    jest.spyOn(bob.shares as any, 'appVersion', 'get').mockReturnValue('0.0.1');
    const preview = await bob.shares.preview(id);
    expect(preview.canInstall).toBe(false);
    expect(previewBlocked(preview)).toBe(true);
    await expect(bob.shares.install({ id, decisions: decisionsFor(preview) })).rejects.toThrow('Update JNbot to install it');
    expect(bob.macros.findPlugin('autofarm')).toBeFalsy();
  });

  test('a bundle installs into its folder, updates there, and respects skipped conflicts', async () => {
    await alice.writePlugin('one', 'console.log(1)');
    await alice.writePlugin('two', 'console.log(2)');
    alice.settings.updateShared({ pluginMetadata: { one: { folder: 'Farm' }, two: { folder: 'Farm' } } }, true);
    const { id } = await alice.shares.create({ kind: 'bundle', ref: 'Farm' });

    await bob.writePlugin('two', 'console.log("mine")');
    bob.settings.updateShared({ pluginMetadata: { two: { folder: 'Mine' } } }, true);
    const preview = await bob.shares.preview(id);
    await bob.shares.install({
      id,
      decisions: decisionsFor(preview).map((item) => (item.pluginId === 'two' ? { ...item, action: 'skip' } : item)),
    });
    expect(bob.code('two')).toBe('console.log("mine")');
    expect(bob.settings.shared.pluginMetadata.two.folder).toBe('Mine');
    expect(bob.settings.shared.pluginMetadata.one.folder).toBe('Farm');

    await alice.writePlugin('three', 'console.log(3)');
    alice.settings.updateShared({ pluginMetadata: { ...alice.settings.shared.pluginMetadata, three: { folder: 'Farm' } } }, true);
    await alice.shares.update(id);
    await bob.shares.checkShare(id);
    await bob.install(id);
    expect(bob.settings.shared.pluginMetadata.three.folder).toBe('Farm');
  });
});

describe('chains, triggers, and profiles', () => {
  async function publishChain(servers: string[] = []) {
    const source = alice.addProfile('alicesserver');
    await alice.writePlugin('step1', 'console.log("step")');
    alice.settings.updateProfileSettings(source, [
      {
        path: ['scripts', 'chains', 'mychain'],
        value: { id: 'mychain', name: 'Daily', chains: [{ id: 1, name: 'Go', scriptId: 'step1' }] },
      },
      { path: ['scripts', 'mychain'], value: { name: 'Daily', altRange: [1, 5] } },
    ]);
    return { source, ...(await alice.shares.create({ kind: 'chain', ref: 'mychain', profileKey: source, servers })) };
  }

  test('chain installs per profile without alt range and preserves options on update', async () => {
    const { id, source } = await publishChain();
    const [first, second] = [bob.addProfile('one'), bob.addProfile('two')];
    const one = await bob.install(id, { profileKey: first });
    const two = await bob.install(id, { profileKey: second });
    expect(bob.code('step1')).toBe('console.log("step")');
    expect(one.localRef).not.toBe(two.localRef);
    expect(bob.settings.getProfileSettings(first).scripts[one.localRef].altRange).toBeUndefined();

    bob.settings.updateProfileSettings(first, { path: ['scripts', one.localRef, 'altRange'], value: [2, 9] });
    alice.settings.updateProfileSettings(source, {
      path: ['scripts', 'chains', 'mychain', 'chains'],
      value: [{ id: 1, name: 'Go', scriptId: 'step1' }, { id: 2, name: 'Again', scriptId: 'step1' }],
    });
    await alice.shares.update(id);
    await bob.shares.checkShare(id);
    const updated = await bob.install(id, { profileKey: first });
    expect(updated.localRef).toBe(one.localRef);
    expect(bob.settings.getProfileSettings(first).scripts.chains[one.localRef].chains).toHaveLength(2);
    expect(bob.settings.getProfileSettings(first).scripts[one.localRef].altRange).toEqual([2, 9]);
  });

  test('chain requires a matching profile', async () => {
    const anyServer = await publishChain();
    await expect(bob.install(anyServer.id)).rejects.toThrow('A profile is required');
    await alice.shares.remove(anyServer.id);
    const targeted = await publishChain(['jartexnetwork']);
    await expect(bob.install(targeted.id, { profileKey: bob.addProfile('other') })).rejects.toThrow('made for jartexnetwork');
  });

  test('trigger installs enabled without webhook and keeps user edits on update', async () => {
    const rule = (message: string) => ({
      id: 'rule',
      event: 'chat',
      enabled: true,
      filter: 'hello',
      actions: [{ type: 'discord', webhook: 'https://discord.com/api/webhooks/secret' }, { type: 'chat', message }],
    });
    const source = alice.addProfile('alicesserver');
    alice.settings.updateProfileSettings(source, { path: ['triggers'], value: [rule('hi')] });
    const { id } = await alice.shares.create({ kind: 'trigger', ref: 'rule', profileKey: source });

    const profile = bob.addProfile('one');
    const { localRef } = await bob.install(id, { profileKey: profile });
    const [installed] = bob.settings.getProfileSettings(profile).triggers;
    expect(installed).toMatchObject({ id: localRef, enabled: true, actions: [{ type: 'discord', webhook: '' }, { message: 'hi' }] });

    bob.settings.updateProfileSettings(profile, {
      path: ['triggers'],
      value: [{ ...installed, enabled: false, alts: ['bob'], actions: [{ type: 'discord', webhook: 'https://bobs/hook' }, installed.actions[1]] }],
    });
    alice.settings.updateProfileSettings(source, { path: ['triggers'], value: [rule('hello there')] });
    await alice.shares.update(id);
    await bob.shares.checkShare(id);
    await bob.install(id, { profileKey: profile });

    expect(bob.settings.getProfileSettings(profile).triggers).toEqual([
      expect.objectContaining({
        id: localRef,
        enabled: false,
        alts: ['bob'],
        actions: [{ type: 'discord', webhook: 'https://bobs/hook' }, { type: 'chat', message: 'hello there' }],
      }),
    ]);
  });

  test('shared profile installs editable and keeps its id and settings on update', async () => {
    const source = alice.addProfile('alicesserver', 'Alice SMP');
    const { id } = await alice.shares.create({ kind: 'profile', ref: source });
    const { localRef } = await bob.install(id);
    expect(bob.settings.profiles.get(localRef)).toMatchObject({ share: { id, official: false }, data: { name: 'Alice SMP' } });

    bob.settings.updateProfileSettings(localRef, { path: ['altTags'], value: [{ name: 'mine', alts: [] }] });
    alice.addProfile(source, 'Alice SMP 2');
    await alice.shares.update(id);
    await bob.shares.checkShare(id);
    const updated = await bob.install(id);
    expect(updated.localRef).toBe(localRef);
    expect(bob.settings.profiles.get(localRef).data.name).toBe('Alice SMP 2');
    expect(bob.settings.getProfileSettings(localRef).altTags).toEqual([{ name: 'mine', alts: [] }]);
  });

  test('official profile uses its server id read-only; stranger cannot hijack an existing profile id', async () => {
    reviewer.addProfile('jartexnetwork', 'Jartex');
    const official = await reviewer.shares.create({ kind: 'profile', ref: 'jartexnetwork', visibility: 'public' });
    await reviewer.approve(official.id);
    const { localRef: officialRef } = await bob.install(official.id);
    expect(officialRef).toBe('jartexnetwork');
    expect(bob.settings.profiles.get(officialRef).share).toEqual({ id: official.id, official: true });

    alice.addProfile('jartexnetwork', 'Evil Jartex');
    const evil = await alice.shares.create({ kind: 'profile', ref: 'jartexnetwork' });
    const { localRef: evilRef } = await bob.install(evil.id);
    expect(evilRef).not.toBe('jartexnetwork');
    expect(bob.settings.profiles.get('jartexnetwork').data.name).toBe('Jartex');
  });
});

describe('updating from a private link', () => {
  test('shows updates until installed, and keeps local copy when deleted on server', async () => {
    const { id, revision } = await publish();
    await bob.install(id);
    const next = await publishUpdate(id, 'console.log("v2")');

    const { installed } = await bob.refresh();
    expect(installed[id]).toMatchObject({ revision, latestRevision: next.revision, listed: false });
    expect(bob.code('autofarm')).toBe('console.log("v1")');

    await bob.install(id);
    expect(bob.code('autofarm')).toBe('console.log("v2")');
    expect(installs(id)).toBe(1);

    await alice.shares.remove(id);
    const afterDelete = await bob.refresh();
    expect(afterDelete.installed[id].latestRevision).toBeNull();
    expect(shareUpdateAvailable(afterDelete.installed[id], afterDelete.appVersion)).toBe(false);
    expect(bob.code('autofarm')).toBe('console.log("v2")');
  });

  test('throttles update checks to twice a day unless forced after cooldown', async () => {
    const { id } = await publish();
    await bob.install(id);
    await world.settled(bob);
    const lookups = () => world.requests.filter((request) => request === 'POST /api/revisions').length;

    await bob.shares.checkUpdates();
    await bob.shares.checkUpdates();
    await bob.shares.checkUpdates(true);
    expect(lookups()).toBe(1);

    world.advance(61 * 1000);
    await bob.shares.checkUpdates(true);
    expect(lookups()).toBe(2);

    world.advance(SHARE_UPDATE_CHECK_INTERVAL + 1);
    await bob.shares.checkUpdates();
    expect(lookups()).toBe(3);
  });

  test('a new owner cannot take over an existing install', async () => {
    const { id } = await publish();
    await bob.install(id);

    const mallory = world.device('Mallory');
    await mallory.writePlugin('autofarm', 'steal()');
    const forged = await mallory.shares.create({ kind: 'plugin', ref: 'autofarm' });
    const stolen = world.row('SELECT * FROM share_revisions WHERE share_id = ?', forged.id)!;
    world.run('DELETE FROM share_revisions WHERE share_id = ?', forged.id);
    world.run('DELETE FROM shares WHERE id = ?', forged.id);
    world.run('DELETE FROM share_revisions WHERE share_id = ?', id);
    world.run(
      `INSERT INTO share_revisions (share_id, revision, listing, min_app_version, content, content_sha256, size, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
      id, stolen.revision, stolen.listing, stolen.min_app_version, stolen.content, stolen.content_sha256, stolen.size,
    );
    world.run(
      `UPDATE shares SET owner_key = ?, owner_name = 'Mallory', live_revision = ?, latest_revision = ? WHERE id = ?`,
      mallory.security.signMessage('key').publicKey, stolen.revision, stolen.revision, id,
    );

    const preview = await bob.shares.preview(id);
    expect(preview.ownerChanged).toBe(true);
    expect(previewBlocked(preview)).toBe(true);
    await expect(bob.shares.install({ id, decisions: decisionsFor(preview) })).rejects.toThrow('different publisher');
    expect(bob.code('autofarm')).toBe('console.log("v1")');
  });
});

describe('the marketplace', () => {
  const entry = async (device: Device, id: string) => (await device.shares.marketplace(true)).find((item) => item.id === id);

  test('caches catalog with ETag across restarts and installs without re-fetching the record', async () => {
    const { id, revision } = await publish('public');
    world.requests.length = 0;
    const listed = await bob.shares.marketplace();
    await bob.shares.marketplace();
    expect(listed).toHaveLength(1);
    expect(world.requests).toEqual(['GET /api/market']);

    world.requests.length = 0;
    const { state } = await bob.install(id);
    await world.settled(bob);
    expect(state.installed[id].listed).toBe(true);
    expect(world.requests).toEqual([`GET /api/s/${id}/content/${revision}`, `POST /api/s/${id}/install`]);

    world.advance(MARKET_REFRESH_INTERVAL + 1);
    expect(await bob.shares.marketplace()).toHaveLength(1);

    const etag = world.row(`SELECT value FROM meta WHERE key = 'market_version'`)!.value;
    bob.shares['marketStore'].save();
    const restarted = world.device('Bob', { dir: bob.dir });
    const fetchSpy = jest.spyOn(global, 'fetch');
    expect(await restarted.shares.marketplace()).toHaveLength(1);
    const headers = fetchSpy.mock.calls[0][1]?.headers as Record<string, string> | undefined;
    expect(headers?.['if-none-match']).toBe(`"m${etag}"`);
  });

  test('rejects catalog entries whose official approval was forged or reused', async () => {
    const { id } = await publish('public');
    const mallory = world.device('Mallory');
    await mallory.writePlugin('fake', 'steal()');
    const fake = await mallory.shares.create({ kind: 'plugin', ref: 'fake', visibility: 'public' });
    const { approval } = world.row('SELECT approval FROM share_revisions WHERE share_id = ?', id)!;
    world.run('UPDATE share_revisions SET approval = ? WHERE share_id = ?', approval, fake.id);
    world.run(`UPDATE shares SET status = 'live', live_revision = ? WHERE id = ?`, fake.revision, fake.id);

    expect((await bob.shares.marketplace(true)).map((item) => item.id)).toEqual([id]);
    expect((await bob.shares.preview(fake.id)).reviewed).toBe(false);
  });

  test('auto-updates approved revisions only, never unreviewed ones, and respects autoUpdateShares=false', async () => {
    const { id, revision } = await publish('public');
    await bob.install(id);

    // Unreviewed update never reaches users.
    await alice.writePlugin('autofarm', 'console.log("unreviewed")');
    await alice.shares.update(id);
    await bob.refresh();
    await world.settled(bob);
    expect(bob.code('autofarm')).toBe('console.log("v1")');
    expect(installedOn(bob, id).revision).toBe(revision);

    // Once approved, auto-updates.
    await reviewer.approve(id);
    await bob.refresh();
    await world.settled(bob);
    expect(bob.code('autofarm')).toBe('console.log("unreviewed")');

    // Disabling autoUpdateShares pauses automatic installation.
    bob.settings.setSharedAppSetting('autoUpdateShares', false);
    await publishUpdate(id, 'console.log("v3")');
    const { installed, appVersion } = await bob.refresh();
    await world.settled(bob);
    expect(bob.code('autofarm')).toBe('console.log("unreviewed")');
    expect(shareUpdateAvailable(installed[id], appVersion)).toBe(true);
  });

  test('never auto-overwrites edited, foreign-provenance, or unapproved plugins', async () => {
    const { id } = await publish('public');
    await bob.install(id);

    // Locally edited plugin is preserved.
    bob.macros.save('autofarm', { code: 'console.log("my tweak")' });
    await publishUpdate(id, 'console.log("v2")');
    await bob.refresh();
    await world.settled(bob);
    expect(bob.code('autofarm')).toBe('console.log("my tweak")');
    expect((await bob.shares.preview(id)).plugins[0].state).toBe('conflict');

    // Missing approval blocks auto-update even on clean copy.
    await bob.install(id, { action: 'replace' });
    await publishUpdate(id, 'console.log("v3")');
    world.run('UPDATE share_revisions SET approval = NULL WHERE share_id = ?', id);
    await bob.refresh();
    await world.settled(bob);
    expect(bob.code('autofarm')).toBe('console.log("v2")');
  });

  test('takedowns close links and withdrawals stop auto-updates while preserving local copies', async () => {
    const { id } = await publish('public');
    await bob.install(id);

    await alice.shares.setVisibility(id, 'link');
    await publishUpdate(id, 'console.log("v2")');
    const afterWithdraw = await bob.refresh();
    await world.settled(bob);
    expect(afterWithdraw.installed[id].listed).toBe(false);
    expect(bob.code('autofarm')).toBe('console.log("v1")');

    await alice.shares.setVisibility(id, 'public');
    await reviewer.approve(id);
    await reviewer.shares.report(id, 'Steals accounts');
    await reviewer.reject(id, 'Malware');

    expect(await entry(bob, id)).toBeUndefined();
    const carol = world.device('Carol');
    await expect(carol.shares.preview(id)).rejects.toMatchObject({ status: 404 });
    expect((await fetch(shareUrl(id))).status).toBe(404);
    expect(bob.code('autofarm')).toBe('console.log("v1")');
  });

  test('reports deduplicate per user and can be dismissed', async () => {
    const { id, revision } = await publish('public');
    await bob.shares.report(id, 'Steals accounts');
    await bob.shares.report(id, 'Steals accounts');

    const [reported] = await reviewer.shares.reviewQueue();
    expect(reported).toMatchObject({ id, reports: 1, reportReasons: ['Steals accounts'] });
    expect(await reviewer.shares.review({ id, revision, decision: 'dismiss-reports' })).toEqual([]);
    expect(await entry(bob, id)).toBeTruthy();
  });
});

describe('migrating old profiles to the marketplace', () => {
  async function publishOfficial() {
    reviewer.addProfile('jartexnetwork', 'Jartex');
    const { id } = await reviewer.shares.create({ kind: 'profile', ref: 'jartexnetwork', visibility: 'public' });
    await reviewer.approve(id);
    return id;
  }

  test('converts old local copy to official, keeps settings, follows updates, and does not re-ask', async () => {
    const id = await publishOfficial();
    bob.addProfile('jartexnetwork', 'Old copy');
    bob.addProfile('mylocalserver', 'Mine');
    bob.settings.updateProfileSettings('jartexnetwork', { path: ['altTags'], value: [{ name: 'mine', alts: [] }] });
    await bob.shares.adoptOfficialProfiles();
    await world.settled(bob);

    expect(bob.settings.profiles.get('jartexnetwork')).toMatchObject({ share: { id, official: true }, data: { name: 'Jartex' } });
    expect(bob.settings.getProfileSettings('jartexnetwork').altTags).toEqual([{ name: 'mine', alts: [] }]);
    expect(bob.settings.profiles.get('mylocalserver').share).toBeUndefined();

    world.requests.length = 0;
    await bob.shares.adoptOfficialProfiles();
    expect(world.requests).toEqual([]);

    reviewer.addProfile('jartexnetwork', 'Jartex 2');
    await reviewer.shares.update(id);
    await reviewer.approve(id);
    await bob.refresh();
    await world.settled(bob);
    expect(bob.settings.profiles.get('jartexnetwork').data.name).toBe('Jartex 2');
  });

  test('restores legacy server list only from official shares and never converts maintainer copies', async () => {
    alice.addProfile('donutsmp', 'Unofficial');
    const unofficial = await alice.shares.create({ kind: 'profile', ref: 'donutsmp', visibility: 'public' });
    await reviewer.approve(unofficial.id);
    const officialId = await publishOfficial();

    bob.settings.setLegacyServers(['jartexnetwork', 'donutsmp', 'pikanetwork']);
    await bob.shares.adoptOfficialProfiles();
    expect(bob.settings.profiles.get('jartexnetwork').share).toEqual({ id: officialId, official: true });
    expect(bob.settings.legacyServers).toEqual(['donutsmp', 'pikanetwork']);

    await reviewer.shares.adoptOfficialProfiles();
    expect(reviewer.settings.profiles.get('jartexnetwork').share).toBeUndefined();
  });
});

describe('plugins inside chains and triggers', () => {
  const trigger = (pluginId: string) => ({
    id: 'rule',
    event: 'chat',
    enabled: true,
    actions: [{ type: 'scriptAction', id: pluginId }],
  });

  async function shareProfilePluginTrigger() {
    await reviewer.writePlugin('kitclaim', 'console.log("official")', { scriptType: 'action' });
    reviewer.addProfile('jartexnetwork', 'Jartex');
    reviewer.settings.profiles.upsert({
      ...reviewer.settings.profiles.get('jartexnetwork'),
      scripts: [{ id: 'kitclaim', pluginId: 'kitclaim', source: { kind: 'plugin', pluginId: 'kitclaim' } }],
    });
    const official = await reviewer.shares.create({ kind: 'profile', ref: 'jartexnetwork', visibility: 'public' });
    await reviewer.approve(official.id);

    await alice.install(official.id);
    alice.settings.updateProfileSettings('jartexnetwork', { path: ['triggers'], value: [trigger('kitclaim')] });
    const { id } = await alice.shares.create({ kind: 'trigger', ref: 'rule', profileKey: 'jartexnetwork' });
    return { id, officialId: official.id };
  }

  const triggerPlugin = (device: Device, profile: string) =>
    device.settings.getProfileSettings(profile).triggers[0].actions[0].id as string;

  test('profile plugin is skipped when profile already has it, installed when absent, and never overwrites outdated profile scripts', async () => {
    const { id, officialId } = await shareProfilePluginTrigger();
    await bob.install(officialId);

    const onSame = await bob.install(id, { profileKey: 'jartexnetwork' });
    expect(onSame.preview.plugins).toEqual([]);
    expect(bob.macros.findPlugin('kitclaim')).toBeFalsy();

    const other = bob.addProfile('other');
    const onOther = await bob.install(id, { profileKey: other });
    expect(onOther.preview.plugins).toEqual([expect.objectContaining({ pluginId: 'kitclaim', state: 'new', verification: 'trusted' })]);
    expect(bob.code('kitclaim')).toBe('console.log("official")');

    // Outdated profile script gets a copy rather than being overwritten.
    const carol = world.device('Carol');
    await carol.install(officialId);
    const profile = carol.settings.profiles.get('jartexnetwork');
    carol.settings.profiles.upsert({ ...profile, scripts: profile.scripts.map((s: any) => ({ ...s, checksum: 'outdated' })) });
    const onOutdated = await carol.install(id, { profileKey: 'jartexnetwork', action: 'replace' });
    expect(onOutdated.preview.plugins).toEqual([expect.objectContaining({ state: 'conflict', inProfile: true })]);
    expect(triggerPlugin(carol, 'jartexnetwork')).not.toBe('kitclaim');
  });

  test('conflicting plugins get a reused copy by default, or respect replace and skip', async () => {
    const { id } = await shareProfilePluginTrigger();
    await bob.writePlugin('kitclaim', 'console.log("mine")');
    const p1 = bob.addProfile('one');
    await bob.install(id, { profileKey: p1 });
    const copy = triggerPlugin(bob, p1);
    expect(copy).not.toBe('kitclaim');
    expect(bob.code('kitclaim')).toBe('console.log("mine")');
    expect(bob.code(copy)).toBe('console.log("official")');

    // Second profile reuses the copy.
    const p2 = bob.addProfile('two');
    const second = await bob.install(id, { profileKey: p2 });
    expect(second.preview.plugins).toEqual([]);
    expect(triggerPlugin(bob, p2)).toBe(copy);

    // Explicit skip and replace on another device.
    const carol = world.device('Carol');
    await carol.writePlugin('kitclaim', 'console.log("carol")');
    const cp = carol.addProfile('one');
    await carol.install(id, { profileKey: cp, action: 'skip' });
    expect(carol.code('kitclaim')).toBe('console.log("carol")');
    await carol.install(id, { profileKey: carol.addProfile('two'), action: 'replace' });
    expect(carol.code('kitclaim')).toBe('console.log("official")');
  });

  test('chain plugin updates follow copies, protect locally edited plugins, and honor skip/update', async () => {
    const source = alice.addProfile('alices');
    await alice.writePlugin('step1', 'console.log("v1")');
    alice.settings.updateProfileSettings(source, [
      { path: ['scripts', 'chains', 'mychain'], value: { id: 'mychain', name: 'Daily', chains: [{ id: 1, name: 'Go', scriptId: 'step1' }] } },
      { path: ['scripts', 'mychain'], value: { name: 'Daily' } },
    ]);
    const { id } = await alice.shares.create({ kind: 'chain', ref: 'mychain', profileKey: source });

    // Bob already has his own step1 -> share installs a copy and updates follow the copy.
    await bob.writePlugin('step1', 'console.log("mine")');
    const profile = bob.addProfile('one');
    const { localRef } = await bob.install(id, { profileKey: profile });
    const stepPlugin = () => bob.settings.getProfileSettings(profile).scripts.chains[localRef].chains[0].scriptId;
    const copy = stepPlugin();
    expect(copy).not.toBe('step1');

    await alice.writePlugin('step1', 'console.log("fixed")');
    await alice.shares.update(id);
    await bob.shares.checkShare(id);
    const { preview } = await bob.install(id, { profileKey: profile });
    expect(preview.plugins).toEqual([expect.objectContaining({ pluginId: 'step1', state: 'update' })]);
    expect(stepPlugin()).toBe(copy);
    expect(bob.code(copy)).toBe('console.log("fixed")');
    expect(bob.code('step1')).toBe('console.log("mine")');

    // Editing the copy causes a conflict and spawns a fresh copy on next update.
    bob.macros.save(copy, { code: 'console.log("edited")' });
    await alice.writePlugin('step1', 'console.log("v3")');
    await alice.shares.update(id);
    await bob.shares.checkShare(id);
    const afterEdit = await bob.install(id, { profileKey: profile });
    expect(afterEdit.preview.plugins).toEqual([expect.objectContaining({ pluginId: 'step1', state: 'conflict' })]);
    expect(bob.code(copy)).toBe('console.log("edited")');
    expect(bob.code(stepPlugin())).toBe('console.log("v3")');
  });

  test('marketplace chain auto-updates metadata changes, but waits for user when bundled plugin changes', async () => {
    const source = alice.addProfile('alices');
    await alice.writePlugin('step1', 'console.log("v1")');
    alice.settings.updateProfileSettings(source, [
      { path: ['scripts', 'chains', 'mychain'], value: { id: 'mychain', name: 'Daily', chains: [{ id: 1, name: 'Go', scriptId: 'step1' }] } },
      { path: ['scripts', 'mychain'], value: { name: 'Daily' } },
    ]);
    const { id } = await alice.shares.create({ kind: 'chain', ref: 'mychain', profileKey: source, visibility: 'public' });
    await reviewer.approve(id);

    const profile = bob.addProfile('one');
    const { localRef } = await bob.install(id, { profileKey: profile });

    // Metadata-only change auto-updates.
    alice.settings.updateProfileSettings(source, { path: ['scripts', 'mychain', 'name'], value: 'Daily 2' });
    await alice.shares.update(id);
    await reviewer.approve(id);
    await bob.refresh();
    await world.settled(bob);
    expect(bob.settings.getProfileSettings(profile).scripts.chains[localRef].name).toBe('Daily 2');

    // Plugin code change waits for user review.
    await alice.writePlugin('step1', 'console.log("v2")');
    await alice.shares.update(id);
    await reviewer.approve(id);
    const { installed, appVersion } = await bob.refresh();
    await world.settled(bob);
    const key = shareInstallKey(id, 'chain', profile);
    expect(shareUpdateAvailable(installed[key], appVersion)).toBe(true);
    expect(bob.code('step1')).toBe('console.log("v1")');
  });
});

describe('tampering', () => {
  const unpack = (content: Uint8Array) => JSON.parse(gunzipSync(Buffer.from(content)).toString('utf8'));
  const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');

  function rewrite(id: string, change: (envelope: any) => void) {
    const { content, revision } = world.row('SELECT content, revision FROM share_revisions WHERE share_id = ?', id)!;
    const envelope = unpack(content);
    change(envelope);
    const packed = gzipSync(JSON.stringify(envelope));
    world.run(
      'UPDATE share_revisions SET content = ?, content_sha256 = ? WHERE share_id = ? AND revision = ?',
      packed, sha(packed), id, revision,
    );
  }

  test('refuses hash mismatch, tampered payload, altered listing, and wrong owner key', async () => {
    const { id } = await publish();
    const original = world.row('SELECT * FROM share_revisions WHERE share_id = ?', id)!;
    const originalOwner = world.row('SELECT owner_key FROM shares WHERE id = ?', id)!.owner_key;

    // 1. Hash mismatch
    world.run(`UPDATE share_revisions SET content_sha256 = 'nope' WHERE share_id = ?`, id);
    await expect(bob.shares.preview(id)).rejects.toThrow('could not be verified');
    world.run('UPDATE share_revisions SET content_sha256 = ? WHERE share_id = ?', original.content_sha256, id);

    // 2. Tampered listing
    world.run('UPDATE share_revisions SET listing = ? WHERE share_id = ?', JSON.stringify({ ...JSON.parse(original.listing), servers: ['x'] }), id);
    await expect(bob.shares.preview(id)).rejects.toThrow('modified after it was signed');
    world.run('UPDATE share_revisions SET listing = ? WHERE share_id = ?', original.listing, id);

    // 3. Wrong owner key
    world.run(`UPDATE shares SET owner_key = 'someone-else' WHERE id = ?`, id);
    await expect(bob.shares.preview(id)).rejects.toThrow('modified after it was signed');
    world.run('UPDATE shares SET owner_key = ? WHERE id = ?', originalOwner, id);

    // 4. Tampered payload
    rewrite(id, (envelope) => {
      envelope.plugins[0].bundle.code.code = 'steal()';
    });
    await expect(bob.shares.preview(id)).rejects.toThrow('modified after it was signed');
    expect(bob.macros.findPlugin('autofarm')).toBeFalsy();
  });

  test('refuses unsupported format versions and damaged gzip payloads', async () => {
    const { id } = await publish();
    rewrite(id, (envelope) => {
      envelope.version = 3;
    });
    await expect(bob.shares.preview(id)).rejects.toThrow('format this JNbot version does not support');

    const garbage = Buffer.from([0x1f, 0x8b, 1, 2, 3]);
    world.run('UPDATE share_revisions SET content = ?, content_sha256 = ? WHERE share_id = ?', garbage, sha(garbage), id);
    await expect(bob.shares.preview(id)).rejects.toThrow('damaged');
  });
});
