import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import {
  PluginSecurityStore,
  exportablePluginInfo,
  pluginContentDigest,
  publisherFingerprint,
} from '../../src/main/src/functions/signing';
import type { MacroInfo } from '../../src/main/src/types';

const info: MacroInfo = {
  name: 'Signed plugin',
  description: 'test',
  pluginId: 'signedplugin',
  editedAt: null,
  createdAt: 1,
  public: false,
  language: 'js',
  scriptType: 'script',
  config: [],
};
const code = { code: 'module.exports = 1;' };

describe('plugin signing v2', () => {
  let directory: string;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jnbot-signing-'));
  });

  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

  test('stores one password-free identity file and signs/verifies bundles', () => {
    const store = new PluginSecurityStore(directory);
    store.setPublisherName('Test Publisher');

    const bundle = store.sign(info, code);
    const result = store.verify(bundle);
    expect(result.status).toBe('trusted');
    expect(result.publisherName).toBe('Test Publisher');
    expect(result.fingerprint).toBe(publisherFingerprint(bundle.signature.publicKey));
    expect(fs.readFileSync(path.join(directory, 'publisher-identity.json'), 'utf8')).toContain('PRIVATE KEY');
    expect(fs.existsSync(path.join(directory, 'identity-secret.bin'))).toBe(false);
  });

  test('rejects metadata tampering, code tampering, publisher-name spoofing, and malformed keys', () => {
    const store = new PluginSecurityStore(directory);
    store.setPublisherName('Test Publisher');
    const bundle = store.sign(info, code);

    for (const field of ['name', 'pluginId', 'scriptType', 'config'] as const) {
      const changed = JSON.parse(JSON.stringify(bundle));
      (changed.info as any)[field] = field === 'config' ? [{ changed: true }] : `changed-${field}`;
      expect(store.verify(changed).status).toBe('invalid');
    }
    expect(store.verify({ ...bundle, code: { code: 'changed' } }).status).toBe('invalid');
    expect(store.verify({ ...bundle, signature: { ...bundle.signature, publisherName: 'Spoofed' } }).status).toBe('invalid');

    const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    expect(store.verify({
      format: 'jnbot-plugin',
      version: 2,
      info,
      code,
      signature: {
        algorithm: 'ed25519',
        publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
        publisherName: 'Wrong key',
        signedAt: new Date().toISOString(),
        value: 'invalid',
      },
    }).status).toBe('invalid');
  });

  test('signs share envelopes and rejects tampered or re-attributed ones', () => {
    const store = new PluginSecurityStore(directory);
    store.setPublisherName('Test Publisher');
    const envelope = { kind: 'plugin', meta: { title: 'Shared' }, plugins: [] };
    const signature = store.signValue(envelope);

    expect(store.verifyValue(envelope, signature)).toMatchObject({ status: 'trusted', publisherName: 'Test Publisher' });
    expect(store.verifyValue({ ...envelope, meta: { title: 'Changed' } }, signature).status).toBe('invalid');
    expect(store.verifyValue(envelope, { ...signature, publisherName: 'Someone else' }).status).toBe('invalid');
    expect(store.isOwnPublicKey(signature.publicKey)).toBe(true);
  });

  test('trusting a publisher persists across reloads and removing trust downgrades provenance', () => {
    const publisher = new PluginSecurityStore(path.join(directory, 'publisher'), []);
    publisher.setPublisherName('Community Publisher');
    const bundle = publisher.sign(info, code);
    const recipient = new PluginSecurityStore(path.join(directory, 'recipient'), []);

    const unknown = recipient.verify(bundle);
    expect(unknown.status).toBe('valid-untrusted');
    recipient.trustPublisher(unknown);
    recipient.setProvenance(info.pluginId, {
      status: 'trusted',
      fingerprint: unknown.fingerprint,
      publisherName: unknown.publisherName,
      signature: unknown.signature,
      contentDigest: pluginContentDigest(info, code),
      installedAt: 1,
    });

    const reloaded = new PluginSecurityStore(path.join(directory, 'recipient'), []);
    expect(reloaded.verify(bundle).status).toBe('trusted');
    reloaded.removeTrustedPublisher(unknown.fingerprint!);
    expect(reloaded.verify(bundle).status).toBe('valid-untrusted');
    expect(reloaded.getProvenance(info.pluginId)?.status).toBe('accepted-once');
  });

  test('unsigned packages remain unsigned while configured official keys are trusted automatically', () => {
    const publisher = new PluginSecurityStore(path.join(directory, 'official'), []);
    publisher.setPublisherName('JNbot Official');
    const bundle = publisher.sign(info, code);
    const recipient = new PluginSecurityStore(path.join(directory, 'recipient'), [bundle.signature.publicKey]);

    expect(recipient.verify({ info: exportablePluginInfo(info), code }).status).toBe('unsigned');
    expect(recipient.verify(bundle).status).toBe('trusted');
    expect(recipient.listTrustedPublishers()).toEqual([
      expect.objectContaining({ publicKey: bundle.signature.publicKey, builtIn: true }),
    ]);
  });

  test('strips AI/security metadata on export and clears stale signature on local edit', () => {
    const portable = exportablePluginInfo({
      ...info,
      security: { status: 'local', contentDigest: 'digest', installedAt: 1, ai: { sourceHash: 'hash', clientId: 'c', networkAllowed: false } },
    });
    expect(portable).not.toHaveProperty('security');
    expect(portable).not.toHaveProperty('ai');

    const store = new PluginSecurityStore(directory);
    store.setPublisherName('Test Publisher');
    const bundle = store.sign(info, code);
    store.setProvenance(info.pluginId, {
      status: 'trusted',
      fingerprint: publisherFingerprint(bundle.signature.publicKey),
      publisherName: bundle.signature.publisherName,
      signature: bundle.signature,
      contentDigest: 'original-digest',
      installedAt: 1,
    });

    store.markModified(info.pluginId, info, { code: 'module.exports = 2;' });
    const provenance = store.getProvenance(info.pluginId);
    expect(provenance).toMatchObject({ status: 'modified' });
    expect(provenance).not.toHaveProperty('signature');
  });

  test('exporting preserves matching publisher signature and re-signs modified content locally', () => {
    const publisher = new PluginSecurityStore(path.join(directory, 'publisher'), []);
    publisher.setPublisherName('Marketplace creator');
    const original = publisher.sign(info, code);
    const exporter = new PluginSecurityStore(path.join(directory, 'exporter'), []);
    exporter.setPublisherName('Exporter');
    exporter.setProvenance(info.pluginId, {
      status: 'accepted-once',
      fingerprint: publisherFingerprint(original.signature.publicKey),
      publisherName: original.signature.publisherName,
      signature: original.signature,
      contentDigest: pluginContentDigest(info, code),
      installedAt: 1,
    });

    expect(exporter.bundleForExport(info, code).signature).toEqual(original.signature);
    const modified = exporter.bundleForExport(info, { code: 'module.exports = 2;' });
    expect(modified.signature).not.toEqual(original.signature);
    expect(modified.signature.publisherName).toBe('Exporter');
  });
});
