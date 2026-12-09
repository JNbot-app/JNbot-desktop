import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { gzipSync } from 'zlib';
import {
  approvalMessage,
  canInstallShare,
  compareAppVersion,
  sniffImageType,
} from '../../src/common/share';
import { PluginSecurityStore } from '../../src/main/src/functions/signing';
import { packContent, unpackContent } from '../../src/main/src/functions/share/ShareApi';
import { SHARE_KIND_HANDLERS, type Envelope, type ShareContext } from '../../src/main/src/functions/share/ShareKinds';

function fakeContext(settings: Record<string, any>): ShareContext {
  const write = (target: any, p: string[], value: unknown) => {
    const last = p.at(-1)!;
    const parent = p.slice(0, -1).reduce((node, key) => (node[key] ??= {}), target);
    parent[last] = value;
  };
  return {
    settings: {
      JNdata: { data: {} },
      getProfileSettings: () => settings,
      updateProfileSettings: (_key: string, changes: any) => {
        for (const { path: p, value } of [changes].flat()) write(settings, p, value);
      },
    },
    macros: { findPlugin: () => null },
  } as unknown as ShareContext;
}

describe('share contract', () => {
  test('compares app versions numerically and ignores build suffixes', () => {
    expect(compareAppVersion('3.10.0', '3.9.9')).toBe(1);
    expect(compareAppVersion('3.3.1-cli', '3.3.1')).toBe(0);
    expect(canInstallShare('3.4.0', '3.3.1')).toBe(false);
    expect(canInstallShare('3.3.1', '3.3.1')).toBe(true);
  });

  test('accepts raster banners only', () => {
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0]))).toBe('image/png');
    expect(sniffImageType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
  });

  test('round-trips compressed content and refuses zip bombs', () => {
    expect(unpackContent(packContent('{"a":1}'))).toBe('{"a":1}');
    expect(() => unpackContent(gzipSync(Buffer.alloc(9 * 1024 * 1024)))).toThrow('too large');
  });

  test('marketplace approvals require an official signature over the exact revision and reviewer key', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const official = publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');
    const message = approvalMessage('AAAAAAAAAA', 'abcdef0123456789', 'listing-sha', 'content-sha');
    const sign = (text: string) => crypto.sign(null, Buffer.from(text), privateKey).toString('base64url');
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jnbot-approval-'));

    try {
      const store = new PluginSecurityStore(directory, [official]);
      expect(store.verifyOfficialMessage(message, sign(message))).toBe(true);
      expect(store.verifyOfficialMessage(approvalMessage('AAAAAAAAAA', 'ffffffffffffffff', 'listing-sha', 'content-sha'), sign(message))).toBe(false);
      expect(new PluginSecurityStore(directory, []).verifyOfficialMessage(message, sign(message))).toBe(false);
      expect(store.isReviewer()).toBe(false);

      const keyFile = path.join(directory, 'official.pem');
      fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
      const reviewer = new PluginSecurityStore(directory, [official], [keyFile]);
      expect(reviewer.isReviewer()).toBe(true);
      expect(reviewer.signMessage('hello').publicKey).toBe(official);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  test('a chain carries its setup code and options, and rejects malformed setup', async () => {
    const setup = "chain.setOptions('Kit Collector', { itemTransfer: 'keep' });";
    const config = [{ name: 'General', options: [{ id: 'salvage', label: 'Salvage', type: 'switch' }] }];
    const from = fakeContext({
      scripts: { chains: { c: { id: 'c', chains: [{ id: '1', name: 'Kits', scriptId: 'kits' }], setup, config } }, c: { name: 'Kits' } },
    });
    const built = await SHARE_KIND_HANDLERS.chain.build('c', from, 'p');
    const shared = { kind: 'chain', payload: built.payload, plugins: [], meta: { servers: [] } } as unknown as Envelope;
    expect(SHARE_KIND_HANDLERS.chain.describe!(shared).find((section) => section.code)?.code).toBe(setup);

    const settings: Record<string, any> = { scripts: {} };
    const id = await SHARE_KIND_HANDLERS.chain.install(shared, { id: 'x', decisions: [], profileKey: 'p' }, fakeContext(settings));
    expect(settings.scripts.chains[id]).toMatchObject({ setup, config });

    const broken = { ...shared, payload: { ...(built.payload as object), setup: { code: setup } } } as unknown as Envelope;
    await expect(
      SHARE_KIND_HANDLERS.chain.install(broken, { id: 'y', decisions: [], profileKey: 'p' }, fakeContext({ scripts: {} })),
    ).rejects.toThrow('Invalid chain share.');
  });
});
