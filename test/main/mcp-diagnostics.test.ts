import { diagnoseRun } from '../../src/main/src/functions/mcp/McpDiagnostics';
import { LogStatus } from '../../src/common/CommonEnums';

const runtime = (logs: unknown[], problems: unknown[] = []) => ({
  profileId: 1,
  activeScripts: Object.assign([], { getScript: () => null, getScriptsByScriptId: () => [] }),
  activeBots: { toArray: () => [] },
  consoleHandler: { recentProblems: () => problems, getAllLogs: () => logs, getErrors: () => [] },
});
const scriptHandler = { profileScriptByPluginId: () => null, macros: { readPluginInfo: () => null, toList: () => [], codeFilePath: () => '' } };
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
