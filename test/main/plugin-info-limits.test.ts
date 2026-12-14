import fs from 'fs';
import os from 'os';
import path from 'path';
import Macros from '../../src/main/src/functions/Macros';
import McpPluginInstaller from '../../src/main/src/functions/mcp/McpPluginInstaller';
import { savePluginSchema } from '../../src/main/src/functions/mcp/McpTools';
import {
  PLUGIN_DESCRIPTION_MAX,
  PLUGIN_NAME_MAX,
  pluginInfoError,
} from '../../src/common/pluginInfoLimits';

const aiName = "Bob's Auto-Farm (v2) & more!".padEnd(PLUGIN_NAME_MAX, '.');
const aiDescription = 'x'.repeat(PLUGIN_DESCRIPTION_MAX);

const mcpAccepts = (name: string, description: string) =>
  savePluginSchema.shape.name.safeParse(name).success &&
  savePluginSchema.shape.description.safeParse(description).success;

describe('plugin name and description limits', () => {
  test('editor and MCP accept and reject the exact same name/description inputs', () => {
    expect(pluginInfoError('A', undefined)).toBeNull();
    const cases: [string, string, boolean][] = [
      [aiName, aiDescription, true],
      ['x'.repeat(PLUGIN_NAME_MAX + 1), '', false],
      ['ok', 'x'.repeat(PLUGIN_DESCRIPTION_MAX + 1), false],
      ['', '', false],
      ['   ', '', false],
    ];
    for (const [name, description, valid] of cases) {
      expect(pluginInfoError(name, description) === null).toBe(valid);
      expect(mcpAccepts(name, description)).toBe(valid);
    }
  });
});

describe('renaming an MCP-created plugin', () => {
  let directory: string;
  let macros: Macros;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-info-limits-'));
    (global as { send?: jest.Mock }).send = jest.fn();
    macros = new Macros({} as never);
    macros.macros_path = directory;
  });

  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

  const install = (input: { name: string; description?: string; targetPluginId?: string }) =>
    new McpPluginInstaller(macros, path.join(directory, 'mcp')).install(
      {
        clientId: 'client',
        language: 'js',
        scriptType: 'script',
        source: 'module.exports = () => true;',
        ...input,
      },
      false,
    );

  test('an installed plugin is clamped to fit editor limits', async () => {
    const { pluginId } = await install({
      name: 'n'.repeat(PLUGIN_NAME_MAX + 40),
      description: 'd'.repeat(PLUGIN_DESCRIPTION_MAX + 200),
    });
    const info = macros.readPluginInfo(pluginId)!;
    expect(pluginInfoError(info.name, info.description)).toBeNull();
  });

  test('edits to name and description survive a later MCP update', async () => {
    const { pluginId } = await install({ name: aiName, description: aiDescription });
    const info = macros.readPluginInfo(pluginId)!;

    macros.saveInfo({ ...info, name: 'Renamed', description: 'New description' });
    expect(macros.readPluginInfo(pluginId)).toMatchObject({ name: 'Renamed', description: 'New description' });

    const current = macros.readPluginInfo(pluginId)!;
    await install({ name: current.name, description: current.description, targetPluginId: pluginId });
    expect(macros.readPluginInfo(pluginId)).toMatchObject({ name: 'Renamed', description: 'New description' });
  });
});
