import { gamemodeName } from '../../src/main/src/functions/ServerDetector';
import { applyServerDetection, type ServerDetection } from '../../src/common/serverDetection';
import { parseProfileAdvanced } from '../../src/common/profileCreation';

describe('server detection', () => {
  it('turns menu item names into gamemode names the selector can match', () => {
    expect(gamemodeName('» Factions «')).toBe('Factions');
    expect(gamemodeName('SKYBLOCK (1.8-1.21)')).toBe('Skyblock');
    expect(gamemodeName('Prison | Season 5')).toBe('Prison');
    expect(gamemodeName('factions-1')).toBe('Factions');
    expect(gamemodeName('Op Prison')).toBe('OpPrison');
    expect(gamemodeName('★ 123 ★')).toBe('');
  });

  it('adds the chosen gamemodes, their join methods and the version to a draft', () => {
    const detection: ServerDetection = {
      onlineMode: false,
      version: '1.8.9',
      summary: '',
      gamemodes: [
        { name: 'Factions', join: { kind: 'selector', hotbarSlot: 1, pick: 'name', staticSlot: 11 } },
        { name: 'Skyblock', join: { kind: 'selector', hotbarSlot: 1, pick: 'name', staticSlot: 13 } },
      ],
    };
    const draft = applyServerDetection({ gamemodes: ['factions'] }, detection, ['Factions']);
    expect(draft).toEqual({
      gamemodes: ['factions'],
      joinBehaviours: { factions: detection.gamemodes[0].join },
      defaultGamemode: 'Factions',
      appSettingsDefaults: { version: '1.8.9' },
    });
    // The shared validator keeps the fallback slot of a name pick.
    expect(parseProfileAdvanced({ joinBehaviours: draft.joinBehaviours }, []).joinBehaviours?.factions)
      .toEqual(detection.gamemodes[0].join);
    expect(applyServerDetection({ appSettingsDefaults: { version: '1.20.4' } }, detection).appSettingsDefaults)
      .toEqual({ version: '1.20.4' });
  });
});
