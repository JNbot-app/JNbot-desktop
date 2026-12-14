import { toRunnableJs } from '../../src/main/src/functions/transpile';

describe('toRunnableJs transpilation', () => {
  const originalEnv = { ...process.env };
  afterEach(() => { process.env = { ...originalEnv }; });

  it('returns non-TypeScript or empty/falsy code untouched', async () => {
    const jsCode = 'const x = 10;\nconsole.log(x);';
    expect(await toRunnableJs(jsCode, 'js' as any)).toBe(jsCode);
    expect(await toRunnableJs(jsCode, undefined)).toBe(jsCode);
    expect(await toRunnableJs('', 'ts')).toBe('');
    expect(await toRunnableJs(null as any, 'ts')).toBeNull();
  });

  it('strips TypeScript syntax, generics, and enums and rewrites imports to CommonJS in mobile runtime', async () => {
    process.env.JNBOT_MOBILE_RUNTIME = 'true';
    const tsCode = `
      import path from 'path';
      interface User { name: string; }
      enum Direction { UP, DOWN }
      class Box<T> { constructor(public value: T) {} }
      export const greet = (user: User): string => path.join(user.name, String(Direction.UP));
    `;
    const result = await toRunnableJs(tsCode, 'ts');
    expect(result).not.toContain('interface User');
    expect(result).not.toContain('<T>');
    expect(result).not.toContain("import path from 'path'");
    expect(result).toContain('require');
    expect(result).toContain('exports.greet');
    expect(result).toContain('Direction');
    expect(result).toContain('Box');
  });
});
