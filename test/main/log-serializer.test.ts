import snapshotLog, {
  logLine,
} from '../../src/main/src/workers/compiler/serializer';

describe('bounded worker log previews', () => {
  it('preserves sibling keys and later arguments before expanding large values', () => {
    const large = Array.from({ length: 50 }, () =>
      Array.from({ length: 50 }, (_, id) => ({ id })),
    );
    expect(snapshotLog([{ first: large, second: { status: 'ready' }, third: { count: 2 } }])).toMatchObject({
      second: { status: 'ready' },
      third: { count: 2 },
    });
    expect(snapshotLog([large, { status: 'ready' }])).toEqual([
      expect.any(Array),
      { status: 'ready' },
    ]);
    expect(snapshotLog(['ready', { health: 20 }])).toEqual(['ready', { health: 20 }]);
  });

  it('bounds wide, deep, long, escaped, and oversized-key payloads within 8KB', () => {
    const manyStrings = Object.fromEntries(
      Array.from({ length: 20 }, (_, id) => [`key${id}`, 'x'.repeat(10_000)]),
    );
    const previewKeys = snapshotLog([manyStrings]);
    expect(typeof previewKeys).toBe('object');
    expect(Object.keys(previewKeys as object)).toEqual(Object.keys(manyStrings));
    expect(Buffer.byteLength(JSON.stringify(previewKeys))).toBeLessThanOrEqual(8 * 1024);

    for (const value of [
      { items: Array.from({ length: 50_000 }, (_, id) => ({ id })) },
      { text: 'x'.repeat(100_000), nested: { a: { b: { c: { d: 1 } } } } },
      { text: '\u0001'.repeat(10_000) },
      Object.fromEntries(Array.from({ length: 20 }, (_, id) => [`${id}${'\u0001'.repeat(10_000)}`, true])),
    ]) {
      const preview = snapshotLog([value]);
      expect(Buffer.byteLength(JSON.stringify(preview))).toBeLessThanOrEqual(8 * 1024);
      expect(logLine(preview)).toContain('truncated');
    }

    const argLine = logLine(snapshotLog(Array.from({ length: 100 }, (_, id) => id)));
    expect(argLine).toContain('omitted');
    expect(Buffer.byteLength(argLine)).toBeLessThanOrEqual(8 * 1024);
  });

  it('handles cycles, throwing getters, and revoked proxies safely', () => {
    const value: Record<string, unknown> = { child: { count: 2 } };
    value.self = value;
    Object.defineProperty(value, 'secret', {
      enumerable: true,
      get: () => { throw new Error('read'); },
    });
    expect(snapshotLog([value])).toMatchObject({
      child: { count: 2 },
      self: '[Circular]',
      secret: '[Getter]',
    });

    const proxy = Proxy.revocable({}, {});
    proxy.revoke();
    expect(() => snapshotLog([proxy.proxy])).not.toThrow();
    expect(logLine(snapshotLog([proxy.proxy]))).toContain('Uninspectable');
  });
});
