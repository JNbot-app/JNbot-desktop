import {
  createPluginPreset,
  deletePluginPreset,
  selectPluginPreset,
  updateScriptSettings,
  useSettingsStore,
} from '../../../../redux/settings';

const setScripts = (scripts: Record<string, any>) =>
  useSettingsStore.setState({
    settings: { ...useSettingsStore.getState().settings, scripts },
  });
const stored = () => useSettingsStore.getState().settings.scripts.miner;

beforeEach(() => {
  jest.clearAllMocks();
  (window as any).ipcRenderer = { get: jest.fn(async () => []), action: jest.fn() };
  setScripts({ miner: { message: 'Default message' } });
});

describe('preset settings', () => {
  test('a new preset starts as a copy and edits stay inside it', () => {
    createPluginPreset('miner', 'Second', 'second');
    updateScriptSettings({ scriptName: 'miner', optionId: 'message', value: 'Edited' });
    expect(stored().message).toBe('Default message');
    expect(stored().$presets.second).toEqual({
      name: 'Second',
      values: { message: 'Edited' },
    });
  });

  test('switching back to Default edits the flat settings again', () => {
    createPluginPreset('miner', 'Second', 'second');
    selectPluginPreset('miner', 'default');
    updateScriptSettings({ scriptName: 'miner', optionId: 'message', value: 'Edited' });
    expect(stored().message).toBe('Edited');
    expect(stored().$presets.second.values.message).toBe('Default message');
  });

  test('deleting the selected preset returns to Default', () => {
    createPluginPreset('miner', 'Second', 'second');
    deletePluginPreset('miner', 'second');
    expect(stored().$preset).toBe('default');
    expect(stored().$presets).toEqual({});
  });
});
