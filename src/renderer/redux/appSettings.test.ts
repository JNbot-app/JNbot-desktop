import { Themes } from '../../common/CommonEnums';
import {
  updateAppSetting,
  updateScriptSettings,
  useSettingsStore,
} from './settings';

describe('app settings updates', () => {
  const ipcAction = jest.fn();
  const profileAction = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    window.ipcRenderer = { action: ipcAction } as any;
    window.messenger = { profileAction } as any;
    window.__appSettings = {};
    useSettingsStore.setState({
      appSettings: {
        server: 'jartexnetwork',
        ip: 'old.example.test',
        sidebarCollapsed: false,
        theme: Themes.GOLD,
      },
      selectedProfileId: 7,
      selectedProfileKey: 'jartexnetwork',
      theme: Themes.GOLD,
    });
  });

  it('sends profile and global settings as single patches', () => {
    updateAppSetting('ip', 'new.example.test');
    updateAppSetting('sidebarCollapsed', true);

    expect(profileAction).toHaveBeenNthCalledWith(1, 7, 'APPSETTINGS_UPDATE', {
      key: 'ip',
      value: 'new.example.test',
    });
    expect(profileAction).toHaveBeenNthCalledWith(2, 7, 'APPSETTINGS_UPDATE', {
      key: 'sidebarCollapsed',
      value: true,
    });
    expect(ipcAction).not.toHaveBeenCalled();
  });

  it('updates local app settings without persisting when no profile is active', () => {
    useSettingsStore.setState({
      selectedProfileId: null,
      appSettings: { ...useSettingsStore.getState().appSettings, gettingStarted: null },
    });
    updateAppSetting('gettingStarted', []);
    updateAppSetting('ip', 'new.example.test');

    expect(useSettingsStore.getState().appSettings.gettingStarted).toEqual([]);
    expect(ipcAction).not.toHaveBeenCalled();
    expect(profileAction).not.toHaveBeenCalled();
  });

  it('sends general settings updates as targeted patches', () => {
    useSettingsStore.setState({
      settings: {
        scripts: {},
        pluginData: {},
        reminders: [],
        triggers: [],
        altTags: [],
        altData: {},
        version: 2,
      },
    });

    updateScriptSettings({
      scriptName: 'chat',
      optionId: 'gamemode',
      value: 'survival',
    });

    expect(profileAction).toHaveBeenCalledWith(7, 'SETTINGS_UPDATE', [
      {
        path: ['scripts', 'chat', 'gamemode'],
        value: 'survival',
      },
    ]);
  });
});
