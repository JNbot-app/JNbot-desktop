import { diagnoseRun } from '../../src/main/src/functions/mcp/McpDiagnostics';
import { LogStatus } from '../../src/common/CommonEnums';

const runtime = (logs: unknown[], problems: unknown[] = []) => ({
  profileId: 1,
  activeScripts: Object.assign([], { getScript: () => null, getScriptsByScriptId: () => [] }),
  activeBots: { toArray: () => [] },
  consoleHandler: { recentProblems: () => problems, getAllLogs: () => logs, getErrors: () => [] },
});
const scriptHandler = { plugins: { profileScript: () => null }, macros: { readPluginInfo: () => null, toList: () => [], codeFilePath: () => '' } };
const plugins = { getOptions: () => ({ values: {} }) };

test('without a target it diagnoses the plugin that failed last and spots a loop', async () => {
  const now = Date.now();
  const logs = Array.from({ length: 12 }, (_, i) => [`Opening kit menu (try ${i})`, LogStatus.INFO, 'Kits', 'kits', now - 1000 * (12 - i)]);
  const result: any = await diagnoseRun(
    scriptHandler as any, {} as any, plugins as any,
    runtime(logs, [{ pluginId: 'kits', name: 'Kits' }]) as any, {},
  );
  expect(result.plugin.pluginId).toBe('kits');
  expect(result.logs).toEqual([expect.objectContaining({ times: 12 })]);
  expect(result.repeating.lines).toEqual([{ line: 'Opening kit menu (try #)', times: 12 }]);
  expect(result.hints.join(' ')).toContain('stuck retrying');
});

test('with nothing to look at it tells the assistant to reproduce the problem', async () => {
  const result: any = await diagnoseRun(scriptHandler as any, {} as any, plugins as any, runtime([]) as any, {});
  expect(result.run).toBeNull();
  expect(result.recentlyEditedPlugins).toEqual([]);
  expect(result.hints[0]).toContain('Reproduce it yourself');
});

test('diagnoses a failing UI extension with its runtime errors and logs', async () => {
  const uiExtensions = {
    recentProblems: () => [{ pluginId: 'statsUi', name: 'Stats', kind: 'profileUi', errorCount: 1, lastAt: Date.now(), lastMessage: '[dashboard] API host not allowed' }],
    getDiagnostics: (_profile: string, id: string) => id === 'statsUi' ? {
      pluginId: 'statsUi',
      name: 'Stats',
      errors: [{ at: Date.now(), phase: 'render', surface: 'dashboard', message: 'API host not allowed' }],
      logs: [{ at: Date.now(), level: 'warn', text: 'fetching stats' }],
    } : null,
  };
  const sh = {
    ...scriptHandler,
    clientEvents: { uiExtensions },
    macros: {
      readPlugin: () => null,
      readPluginInfo: (id: string) => id === 'statsUi' ? { pluginId: 'statsUi', name: 'Stats', scriptType: 'profileUi', language: 'ts', network: ['api.example.com'] } : null,
      toList: () => [],
      codeFilePath: () => '',
    },
  };
  const result: any = await diagnoseRun(sh as any, {} as any, plugins as any, { ...runtime([]), profileKey: 'pika' } as any, {});
  expect(result.plugin.pluginId).toBe('statsUi');
  expect(result.uiExtension.errors[0].message).toContain('API host not allowed');
  expect(result.uiExtension.logs[0].text).toBe('fetching stats');
  expect(result.hints.join(' ')).toContain('save_plugin network');
});
