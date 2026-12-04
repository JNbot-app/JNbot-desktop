import { MinecraftLauncherTypes } from '../../src/common/CommonEnums';
import {
  DEFAULT_MC_VERSION,
  normalizeLauncherSettings,
  selectedInstallation,
} from '../../src/common/launcher';

describe('launcher settings', () => {
  test('turns pre-installation options into one installation', () => {
    const settings = normalizeLauncherSettings({
      username: 'Steve',
      version: '1.20.1',
      launcherFlags: MinecraftLauncherTypes.FORGE,
      maxMemoryMB: 4096,
      window: { fullscreen: true },
      gamemode: 'Skyblock',
      minecraftDirectory: '/games/.minecraft',
    });

    expect(settings).toEqual({
      username: 'Steve',
      selected: 'default',
      minecraftDirectory: '/games/.minecraft',
      installations: [
        {
          id: 'default',
          name: 'Forge',
          version: '1.20.1',
          launcherFlags: MinecraftLauncherTypes.FORGE,
          mods: [],
          modPacks: [],
          maxMemoryMB: 4096,
          fullscreen: true,
          extraJvmArgs: undefined,
        },
      ],
    });
  });

  test('starts new users on the JNbot client', () => {
    const installation = selectedInstallation(normalizeLauncherSettings(undefined));
    expect(installation.launcherFlags).toBe(MinecraftLauncherTypes.JNBOT_CLIENT);
    expect(installation.version).toBe(DEFAULT_MC_VERSION);
  });

  test('selects the first installation when the selected one is gone', () => {
    const settings = normalizeLauncherSettings({
      username: '',
      selected: 'deleted',
      installations: [
        { id: 'a', name: 'A', version: '1.21.11', launcherFlags: 0, mods: [], modPacks: [] },
      ],
    });
    expect(settings.selected).toBe('a');
  });
});
