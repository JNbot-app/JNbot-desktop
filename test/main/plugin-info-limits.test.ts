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

// AI-written plugins tend to use punctuation and long descriptions.
const aiName = "Bob's Auto-Farm (v2) & more!".padEnd(PLUGIN_NAME_MAX, '.');
const aiDescription = 'x'.repeat(PLUGIN_DESCRIPTION_MAX);

const mcpAccepts = (name: string, description: string) =>
  savePluginSchema.shape.name.safeParse(name).success &&
  savePluginSchema.shape.description.safeParse(description).success;

describe('plugin name and description limits', () => {
  test('pluginInfoError accepts anything up to the limits', () => {
    expect(pluginInfoError(aiName, aiDescription)).toBeNull();
    expect(pluginInfoError('A', undefined)).toBeNull();
  });

  test('pluginInfoError rejects blank, too long names and descriptions', () => {
    expect(pluginInfoError('', '')?.name).toBeDefined();
    expect(pluginInfoError('   ', '')?.name).toBeDefined();
    expect(pluginInfoError('x'.repeat(PLUGIN_NAME_MAX + 1), '')?.name).toBeDefined();
    expect(
      pluginInfoError('ok', 'x'.repeat(PLUGIN_DESCRIPTION_MAX + 1))?.description,
    ).toBeDefined();
  });

  // Regression: MCP allowed names/descriptions the editor rejected, so edits to
  // AI-made plugins were silently dropped. Both sides must accept the same input.
  test('MCP accepts exactly what the editor accepts', () => {
    const cases: [string, string][] = [
      [aiName, aiDescription],
      ['x'.repeat(PLUGIN_NAME_MAX + 1), ''],
      ['ok', 'x'.repeat(PLUGIN_DESCRIPTION_MAX + 1)],
      ['', ''],
      ['   ', ''],
    ];
    for (const [name, description] of cases)
      expect([name, mcpAccepts(name, description)]).toEqual([
        name,
        pluginInfoError(name, description) === null,
      ]);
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

  test('an installed plugin always fits the editor limits', async () => {
    const { pluginId } = await install({
      name: 'n'.repeat(PLUGIN_NAME_MAX + 40),
      description: 'd'.repeat(PLUGIN_DESCRIPTION_MAX + 200),
    });
    const info = macros.readPluginInfo(pluginId)!;
    expect(pluginInfoError(info.name, info.description)).toBeNull();
  });

  test('edits to name and description are saved and survive a later MCP update', async () => {
    const { pluginId } = await install({ name: aiName, description: aiDescription });
    const info = macros.readPluginInfo(pluginId)!;

    // What the editor sends through SAVE_MACRO_INFO (including the security field).
    macros.saveInfo({ ...info, name: 'Renamed', description: 'New description' });
    expect(macros.readPluginInfo(pluginId)).toMatchObject({
      name: 'Renamed',
      description: 'New description',
    });
    expect(macros.toList().find((p) => p.pluginId === pluginId)?.name).toBe('Renamed');

    // A code update from MCP passes the current name through (see resolvePluginUpdate).
    const current = macros.readPluginInfo(pluginId)!;
    await install({
      name: current.name,
      description: current.description,
      targetPluginId: pluginId,
    });
    expect(macros.readPluginInfo(pluginId)).toMatchObject({
      name: 'Renamed',
      description: 'New description',
    });
  });
});
