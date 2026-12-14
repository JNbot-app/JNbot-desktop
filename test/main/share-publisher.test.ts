import { SHARE_ORIGIN, shareStatusLabel, shareUrl } from '../../src/common/share';
import { cleanupUserData } from './helpers';
import { ShareWorld, type Device } from './shareWorld';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

let world: ShareWorld;
let alice: Device;
let reviewer: Device;

beforeEach(() => {
  world = new ShareWorld();
  alice = world.device('Alice');
  reviewer = world.device('JNbot', { reviewer: true });
});
afterEach(() => world.close());
afterAll(cleanupUserData);

const listed = async (device: Device, id: string) => (await device.shares.marketplace(true)).some((entry) => entry.id === id);

async function publishPlugin(visibility: 'link' | 'public' = 'link', code = 'console.log("v1")') {
  await alice.writePlugin('autofarm', code, { description: 'Farms for you', scriptType: 'action' });
  return alice.shares.create({ kind: 'plugin', ref: 'autofarm', visibility });
}

describe('publishing a private link', () => {
  test('full link lifecycle: upload, dedupe, detect edits, update, and delete', async () => {
    const owned = await publishPlugin();
    expect(owned).toMatchObject({ kind: 'plugin', ref: 'autofarm', title: 'autofarm', visibility: 'link', status: 'none' });
    expect(alice.shares.state().owned[owned.id]).toEqual(owned);
    const response = await fetch(shareUrl(owned.id, SHARE_ORIGIN));
    expect(await response.text()).toContain('Shared by <strong>Alice</strong>');

    // Re-sharing the same item reuses the share.
    const second = await alice.shares.create({ kind: 'plugin', ref: 'autofarm' });
    expect(second.id).toBe(owned.id);
    expect(world.row('SELECT COUNT(*) AS count FROM shares')!.count).toBe(1);

    // Edit detection and immediate update.
    expect(await alice.shares.hasChanges(owned.id)).toBe(false);
    await alice.writePlugin('autofarm', 'console.log("v2")', { description: 'Farms for you', scriptType: 'action' });
    expect(await alice.shares.hasChanges(owned.id)).toBe(true);
    const updated = await alice.shares.update(owned.id);
    expect(updated.revision).not.toBe(owned.revision);
    expect(await alice.shares.hasChanges(owned.id)).toBe(false);
    expect(world.row('SELECT COUNT(*) AS count FROM share_revisions WHERE share_id = ?', owned.id)!.count).toBe(1);

    // Local deletion is reported; removing deletes from server.
    await alice.macros.delete('autofarm');
    alice.macros.invalidateLocalCache();
    expect(await alice.shares.hasChanges(owned.id)).toBe('deleted');
    await alice.shares.remove(owned.id);
    expect(world.row('SELECT id FROM shares WHERE id = ?', owned.id)).toBeUndefined();
    await expect(alice.shares.update(owned.id)).rejects.toThrow('Share not found.');
  });

  test('deleting a share already gone from the server still forgets it', async () => {
    const { id } = await publishPlugin();
    world.run('DELETE FROM shares WHERE id = ?', id);
    expect((await alice.shares.remove(id)).owned[id]).toBeUndefined();
  });

  test('another publisher cannot modify, delete, or publish someone else’s share', async () => {
    const { id } = await publishPlugin();
    const mallory = world.device('Mallory');
    await mallory.writePlugin('autofarm', 'steal()');
    const forged = await mallory.shares.create({ kind: 'plugin', ref: 'autofarm' });
    (mallory.shares as any).file.owned[id] = { ...forged, id };
    await expect(mallory.shares.update(id)).rejects.toMatchObject({ status: 403 });
    await expect(mallory.shares.remove(id)).rejects.toMatchObject({ status: 403 });
    await expect(mallory.shares.setVisibility(id, 'public')).rejects.toMatchObject({ status: 403 });
  });

  test('hosts data URI banners and links image URLs', async () => {
    await alice.writePlugin('hosted', 'console.log(1)', { banner: PNG });
    const hosted = await alice.shares.create({ kind: 'plugin', ref: 'hosted' });
    const banner = await fetch(`${SHARE_ORIGIN}/api/s/${hosted.id}/banner/${hosted.revision}`);
    expect(banner.headers.get('content-type')).toBe('image/png');

    await alice.writePlugin('linked', 'console.log(1)', { banner: 'https://example.com/banner.png' });
    const linked = await alice.shares.create({ kind: 'plugin', ref: 'linked' });
    const { listing } = world.row('SELECT listing FROM share_revisions WHERE share_id = ?', linked.id)!;
    expect(JSON.parse(listing).bannerUrl).toBe('https://example.com/banner.png');
  });
});

describe('publishing to the marketplace', () => {
  test('stays off the catalog until approved, can promote a link, and withdraws back to link', async () => {
    const owned = await publishPlugin();
    const pending = await alice.shares.setVisibility(owned.id, 'public');
    expect(shareStatusLabel(pending).label).toBe('Pending review');
    expect(await listed(alice, owned.id)).toBe(false);

    const queue = await reviewer.shares.reviewQueue();
    expect(queue.find((entry) => entry.id === owned.id)).toMatchObject({ status: 'pending', publisher: { name: 'Alice' } });
    const preview = await reviewer.shares.preview({ link: owned.id, revision: owned.revision });
    expect(preview).toMatchObject({ reviewing: true, reviewed: false });

    await reviewer.approve(owned.id);
    expect(await listed(alice, owned.id)).toBe(true);
    expect(shareStatusLabel((await alice.refresh()).owned[owned.id]).label).toBe('On marketplace');

    expect(await alice.shares.setVisibility(owned.id, 'link')).toMatchObject({ visibility: 'link', status: 'none', pending: false });
    expect(await listed(alice, owned.id)).toBe(false);
  });

  test('only reviewers can review, and cannot approve a revision replaced after loading the queue', async () => {
    await expect(alice.shares.reviewQueue()).rejects.toThrow('Only JNbot reviewers');
    await expect(alice.shares.review({ id: 'AAAAAAAAAA', revision: 'x', decision: 'approve' })).rejects.toThrow(
      'Only JNbot reviewers',
    );

    const { id } = await publishPlugin('public');
    const [entry] = await reviewer.shares.reviewQueue();
    await alice.writePlugin('autofarm', 'console.log("sneaky")');
    await alice.shares.update(id);
    await expect(reviewer.shares.review({ id, revision: entry.revision, decision: 'approve' })).rejects.toThrow(
      'no longer waiting',
    );
    expect(await listed(alice, id)).toBe(false);
  });

  test('approved version stays live while pending updates replace each other until approved', async () => {
    const { id, revision } = await publishPlugin('public');
    await reviewer.approve(id);
    await alice.refresh();

    await alice.writePlugin('autofarm', 'console.log("v2")');
    expect(shareStatusLabel(await alice.shares.update(id)).label).toBe('Update in review');
    expect((await alice.shares.marketplace(true)).find((entry) => entry.id === id)?.revision).toBe(revision);

    await alice.writePlugin('autofarm', 'console.log("v3")');
    const second = await alice.shares.update(id);
    expect(world.row('SELECT COUNT(*) AS count FROM share_revisions WHERE share_id = ?', id)!.count).toBe(2);

    await reviewer.approve(id);
    expect((await alice.shares.marketplace(true)).find((entry) => entry.id === id)?.revision).toBe(second.revision);
    expect(world.row('SELECT COUNT(*) AS count FROM share_revisions WHERE share_id = ?', id)!.count).toBe(1);
  });

  test('rejected submissions and rejected updates keep notes and leave live versions intact', async () => {
    const { id } = await publishPlugin('public');
    await reviewer.reject(id, 'Remove webhook');
    expect((await alice.refresh()).owned[id]).toMatchObject({ status: 'rejected', note: 'Remove webhook' });

    await alice.writePlugin('autofarm', 'console.log("v2")');
    const resubmitted = await alice.shares.update(id);
    expect(resubmitted).toMatchObject({ status: 'pending', note: null });
    await reviewer.approve(id);

    await alice.writePlugin('autofarm', 'console.log("v3")');
    await alice.shares.update(id);
    await reviewer.reject(id, 'Not this one');
    expect(shareStatusLabel((await alice.refresh()).owned[id]).label).toBe('Update rejected');
    expect((await alice.shares.marketplace(true)).find((entry) => entry.id === id)?.revision).toBe(resubmitted.revision);
  });
});

describe('what a share strips before upload', () => {
  const envelopeOf = async (id: string) => {
    const { revision } = world.row('SELECT latest_revision AS revision FROM shares WHERE id = ?', id) as { revision: string };
    const { gunzipSync } = require('zlib');
    const { content } = world.row('SELECT content FROM share_revisions WHERE share_id = ? AND revision = ?', id, revision)!;
    return gunzipSync(Buffer.from(content)).toString('utf8') as string;
  };

  test('a trigger strips webhooks, folders, alts and tags', async () => {
    const profile = alice.addProfile('myserver');
    alice.settings.updateProfileSettings(profile, {
      path: ['triggers'],
      value: [{
        id: 'mine',
        event: 'chat',
        enabled: true,
        filter: 'hello',
        alts: ['SecretAlt'],
        tags: ['private-tag'],
        actions: [
          { type: 'discord', webhook: 'https://discord.com/api/webhooks/secret' },
          { type: 'log', directory: '/Users/alice/logs' },
          { type: 'chat', message: 'hi' },
        ],
      }],
    });
    const { id } = await alice.shares.create({ kind: 'trigger', ref: 'mine', profileKey: profile });

    const envelope = await envelopeOf(id);
    for (const secret of ['discord.com/api', '/Users/alice', 'SecretAlt', 'private-tag']) {
      expect(envelope).not.toContain(secret);
    }
    const { listing } = world.row('SELECT listing FROM share_revisions WHERE share_id = ?', id)!;
    expect(JSON.parse(listing).stripped).toEqual(['Discord webhook', 'Log directory', 'Selected alts and tags']);
  });

  test('a chain bundles its plugins and strips alt range and tags', async () => {
    const profile = alice.addProfile('myserver');
    await alice.writePlugin('step1', 'console.log("step")');
    alice.settings.updateProfileSettings(profile, [
      { path: ['scripts', 'chains', 'mychain'], value: { id: 'mychain', name: 'Daily', chains: [{ id: 1, name: 'Go', scriptId: 'step1' }] } },
      { path: ['scripts', 'mychain'], value: { name: 'Daily', altRange: [1, 5], withTags: ['private-tag'] } },
    ]);
    const { id } = await alice.shares.create({ kind: 'chain', ref: 'mychain', profileKey: profile });

    const envelope = JSON.parse(await envelopeOf(id));
    expect(envelope.plugins.map((item: any) => item.source.pluginId)).toEqual(['step1']);
    expect(JSON.stringify(envelope)).not.toContain('private-tag');
    expect(envelope.meta.stripped).toEqual(['Alt range, tags and ignored alts']);
  });

  test('a profile is shared without its alts or settings', async () => {
    const profile = alice.addProfile('myserver', 'My server');
    alice.settings.updateProfileSettings(profile, { path: ['altTags'], value: [{ name: 'private-tag', alts: ['SecretAlt'] }] });
    const owned = await alice.shares.create({ kind: 'profile', ref: profile });
    expect(owned.title).toBe('My server');
    expect(await envelopeOf(owned.id)).not.toContain('SecretAlt');
    expect(await alice.shares.hasChanges(owned.id)).toBe(false);
  });
});
