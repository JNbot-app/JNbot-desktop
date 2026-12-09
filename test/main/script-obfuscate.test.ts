import {
  obfuscateCode,
  deobfuscateCode,
  obfuscateCodeToBase64,
  inflatePluginPayload,
} from '../../src/main/src/functions/scriptObfuscate';

describe('scriptObfuscate', () => {
  it('round-trips objects, arrays, and primitives while obscuring plaintext', () => {
    for (const item of [
      { code: 'console.log("hello");', enabled: true },
      ['step1', 'step2', { nested: 123 }],
      'simple string payload',
      123456,
      null,
    ]) {
      const obfuscated = obfuscateCode(item);
      expect(Buffer.isBuffer(obfuscated)).toBe(true);
      expect(obfuscated.toString('utf8')).not.toContain('console.log');
      expect(deobfuscateCode(obfuscated)).toEqual(item);
    }
  });

  it('throws when deobfuscating corrupted, truncated, or empty buffers', () => {
    const valid = obfuscateCode({ secret: 'password' });
    const truncated = valid.subarray(0, Math.floor(valid.length / 2));
    expect(() => deobfuscateCode(truncated)).toThrow();

    const corrupted = Buffer.from(valid);
    corrupted[0] ^= 0xff;
    corrupted[1] ^= 0xaa;
    expect(() => deobfuscateCode(corrupted)).toThrow();

    expect(() => deobfuscateCode(Buffer.alloc(0))).toThrow();
  });

  it('inflatePluginPayload decodes codeObf only when code is undefined', () => {
    const codeObj = { main: 'export default () => {}' };
    const inflated = inflatePluginPayload({
      id: 'my-plugin',
      codeObf: obfuscateCodeToBase64(codeObj),
    });
    expect(inflated).toEqual({ id: 'my-plugin', code: codeObj });
    expect((inflated as any).codeObf).toBeUndefined();

    const withExistingCode = { id: 'my-plugin', code: { main: 'existing' }, codeObf: 'ignored' };
    expect(inflatePluginPayload(withExistingCode)).toBe(withExistingCode);
  });
});
