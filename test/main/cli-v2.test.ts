import { getRunnableScripts } from '../../src/cli/v2/actions';
import { OutputRouter, redact } from '../../src/cli/v2/output';
import { commandArguments } from '../../src/cli/v2/commandLine';
import { generateTerminalQrLines, getRawQrGrid } from '../../src/cli/v2/qr';

describe('CLI v2 helpers', () => {
  it('redacts remote-access and cloud secrets', () => {
    expect(redact('https://example.test?token=secret&room=abc')).toContain('token=[redacted]');
    expect(redact('shareKey=topsecret')).toContain('shareKey=[redacted]');
  });

  it('renders terminal QR codes with a four-module quiet zone and square cells', () => {
    const text = 'jnbot://connect?room=room_123&token=tok_abc&id=dev_1';
    const grid = getRawQrGrid(text);
    const lines = generateTerminalQrLines(text);

    expect(lines).toHaveLength(grid.length);
    for (let i = 0; i < 4; i++) {
      expect(grid[i].every((m) => !m)).toBe(true);
      expect(grid[grid.length - 1 - i].every((m) => !m)).toBe(true);
      expect(grid.every((row) => !row[i] && !row[row.length - 1 - i])).toBe(true);
    }
    expect(lines[0]).toHaveLength(grid[0].length * 2);
    expect(generateTerminalQrLines('')).toEqual([]);
  });

  it('bounds large objects captured from the process console', () => {
    const output = new OutputRouter();
    output.install();
    try {
      console.log({ items: Array.from({ length: 50_000 }, (_, id) => id) });
    } finally {
      output.restore();
    }
    expect(Buffer.byteLength(output.list()[0].message)).toBeLessThanOrEqual(8 * 1024);
    expect(output.list()[0].message).toContain('truncated');
  });

  it('parses palette commands with an optional prefix and quoted values', () => {
    expect(commandArguments('jnbot plugin run "My plugin"')).toEqual([
      'plugin', 'run', 'My plugin',
    ]);
    expect(commandArguments("profile use 'jartex network'")).toEqual([
      'profile', 'use', 'jartex network',
    ]);
  });

  it('lists runnable scripts once, with profile scripts first and chains last', async () => {
    const info = (pluginId: string, scriptType = 'script') => ({ pluginId, name: pluginId, scriptType });
    const runtime = {
      handler: {
        getBootstrapRuntime: () => ({ profileId: 1, profileKey: 'p' }),
        plugins: { isDisallowed: (_: number, id: string) => id === 'blocked' },
        macros: {
          toList: () => [info('shared', 'action'), info('library'), info('blocked'), info('ui', 'profileUi')],
        },
        settings: {
          JNdata: { data: { p: { scripts: [{ id: 's1', pluginId: 'shared' }, { id: 's2', pluginId: 'broken' }] } } },
          profiles: {
            scripts: {
              resolveInfo: async ({ id }: { id: string }) =>
                id === 's1' ? { info: info('shared', 'action') } : { error: 'Failed' },
            },
          },
          getProfileSettings: () => ({
            scripts: { chains: { c1: { id: 'c1', chains: [], name: 'Old' } }, c1: { name: 'Daily' } },
          }),
        },
      },
    } as any;

    const scripts = await getRunnableScripts(runtime);
    expect(scripts.map(({ info: { pluginId }, profileScriptId }) => [pluginId, profileScriptId])).toEqual([
      ['shared', 's1'],
      ['library', undefined],
      ['chain:c1', undefined],
    ]);
    expect(scripts[2].info.name).toBe('Daily');
  });
});
