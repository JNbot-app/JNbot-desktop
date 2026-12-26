import path from 'node:path';
import {
  decodeMinecraftInvite,
  decodeProxyShareInvite,
  encodeMinecraftInvite,
  encodeProxyShareInvite,
  randomSecret,
  roomIdFromHostKey,
} from '../../src/main/src/functions/minecraftServer/invite';
import {
  decodeTunnelFrame,
  encodeTunnelFrame,
  TUNNEL_CHUNK_BYTES,
  TunnelFrameType,
} from '../../src/main/src/functions/minecraftServer/tunnelProtocol';
import MinecraftServerManager from '../../src/main/src/functions/minecraftServer/MinecraftServerManager';
import {
  cleanupUserData,
  freshUserData,
  readJson,
} from './helpers';

afterAll(cleanupUserData);

describe('proxy share links', () => {
  const invite = () => ({
    v: 1 as const,
    r: roomIdFromHostKey(randomSecret()),
    k: randomSecret(),
    a: 'Account',
    m: '1.21.11',
    p: 'watch' as const,
    x: Date.now() + 60_000,
  });

  test('round-trips and rejects expired or foreign links', () => {
    const share = invite();
    expect(decodeProxyShareInvite(encodeProxyShareInvite(share))).toEqual(share);
    expect(() =>
      decodeProxyShareInvite(encodeProxyShareInvite({ ...share, x: Date.now() - 1 })),
    ).toThrow('expired');
    expect(() => encodeProxyShareInvite({ ...share, p: 'admin' as never })).toThrow();
    expect(() => decodeProxyShareInvite('jnbot-mc:v1:e30')).toThrow();
  });
});

describe('Minecraft server invites', () => {
  test('round-trips only the public invite fields', () => {
    const hostKey = randomSecret();
    const invite = {
      v: 1 as const,
      r: roomIdFromHostKey(hostKey),
      k: randomSecret(),
      n: 'Friends only',
      m: '1.21.11',
    };

    expect(decodeMinecraftInvite(encodeMinecraftInvite(invite))).toEqual(
      invite,
    );
    expect(encodeMinecraftInvite(invite)).not.toContain(hostKey);
  });

  test('rejects malformed invites', () => {
    for (const value of [
      '',
      'jnbot-mc:v2:e30',
      'jnbot-mc:v1:not-json',
      `jnbot-mc:v1:${Buffer.from(JSON.stringify({ v: 1, r: 'short' })).toString('base64url')}`,
    ]) {
      expect(() => decodeMinecraftInvite(value)).toThrow();
    }
  });
});

describe('Minecraft tunnel framing', () => {
  test('round-trips binary payloads and enforces frame/protocol bounds', () => {
    const payload = Buffer.from([0, 1, 2, 255]);
    const frame = decodeTunnelFrame(
      encodeTunnelFrame(TunnelFrameType.DATA, 0xfedcba98, payload),
    );
    expect(frame).toMatchObject({ type: TunnelFrameType.DATA, streamId: 0xfedcba98, payload });

    expect(() =>
      encodeTunnelFrame(TunnelFrameType.DATA, 1, Buffer.alloc(TUNNEL_CHUNK_BYTES + 1)),
    ).toThrow('too large');
    expect(() => decodeTunnelFrame(Buffer.alloc(5))).toThrow('Malformed');

    const wrongVersion = encodeTunnelFrame(TunnelFrameType.PING);
    wrongVersion[0] = 2;
    expect(() => decodeTunnelFrame(wrongVersion)).toThrow('Unsupported');

    const unknownType = encodeTunnelFrame(TunnelFrameType.PING);
    unknownType[1] = 255;
    expect(() => decodeTunnelFrame(unknownType)).toThrow('Unknown');
  });
});

describe('Minecraft server credential persistence', () => {
  test('stores password-free credentials and reuses them after restart', async () => {
    const directory = freshUserData();
    require('electron').__setUserDataDir(directory);
    (global as unknown as { send?: jest.Mock }).send = jest.fn();
    const bridge = { getMcBridgeServer: () => undefined };
    const first = new MinecraftServerManager(bridge as never);
    const created = await first.createDedicated({
      name: 'Private server',
      version: '1.21.11',
      eulaAccepted: true,
      memoryMB: 1024,
    });
    const invite = first.invite(created.id);
    await first.close();

    const persisted = readJson(path.join(directory, 'minecraft-servers.json'));
    expect(persisted.servers[0].hostKey).not.toMatch(/^(safe|plain):/);
    expect(persisted.servers[0].accessKey).not.toMatch(/^(safe|plain):/);

    const second = new MinecraftServerManager(bridge as never);
    expect(second.invite(created.id)).toBe(invite);
    await second.close();
  });
});
