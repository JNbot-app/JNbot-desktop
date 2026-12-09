import {
  TUNNEL_VERSION,
  TUNNEL_CHUNK_BYTES,
  TunnelFrameType,
  encodeTunnelFrame,
  decodeTunnelFrame,
} from '../../src/main/src/functions/minecraftServer/tunnelProtocol';

describe('tunnelProtocol', () => {
  it('round-trips every frame type, payload encoding, Uint8Array, and uint32 rollover', () => {
    const types = [
      TunnelFrameType.AUTH,
      TunnelFrameType.AUTH_OK,
      TunnelFrameType.OPEN,
      TunnelFrameType.DATA,
      TunnelFrameType.END,
      TunnelFrameType.RESET,
      TunnelFrameType.PING,
      TunnelFrameType.PONG,
    ];
    for (const type of types) {
      const payload = Buffer.from(`test-payload-type-${type}`);
      const decoded = decodeTunnelFrame(encodeTunnelFrame(type, 12345, payload));
      expect(decoded.type).toBe(type);
      expect(decoded.streamId).toBe(12345);
      expect(decoded.payload).toEqual(payload);
    }

    const strFrame = encodeTunnelFrame(TunnelFrameType.DATA, 42, 'hello-tunnel');
    expect(strFrame.readUInt8(0)).toBe(TUNNEL_VERSION);
    expect(decodeTunnelFrame(new Uint8Array(strFrame.buffer, strFrame.byteOffset, strFrame.byteLength)).payload.toString('utf8')).toBe('hello-tunnel');

    expect(encodeTunnelFrame(TunnelFrameType.OPEN, -1).readUInt32BE(2)).toBe(0xffffffff);
    expect(encodeTunnelFrame(TunnelFrameType.DATA, 1, Buffer.alloc(TUNNEL_CHUNK_BYTES, 0xaa)).length).toBe(
      6 + TUNNEL_CHUNK_BYTES,
    );
  });

  it('rejects oversized encode payloads and malformed decode inputs', () => {
    expect(() => encodeTunnelFrame(TunnelFrameType.DATA, 1, Buffer.alloc(TUNNEL_CHUNK_BYTES + 1))).toThrow(
      'Minecraft tunnel frame is too large',
    );

    for (const bad of [null, undefined, 'not a buffer', { length: 10 }, Buffer.alloc(0), Buffer.alloc(5), Buffer.alloc(6 + TUNNEL_CHUNK_BYTES + 1)]) {
      expect(() => decodeTunnelFrame(bad)).toThrow('Malformed Minecraft tunnel frame');
    }
  });

  it('rejects unsupported protocol versions and unknown frame types', () => {
    const badVersion = encodeTunnelFrame(TunnelFrameType.PING);
    badVersion.writeUInt8(99, 0);
    expect(() => decodeTunnelFrame(badVersion)).toThrow('Unsupported Minecraft tunnel version');

    const badType = encodeTunnelFrame(TunnelFrameType.PING);
    for (const type of [0, 9, 255]) {
      badType.writeUInt8(type, 1);
      expect(() => decodeTunnelFrame(badType)).toThrow('Unknown Minecraft tunnel frame');
    }
  });
});
