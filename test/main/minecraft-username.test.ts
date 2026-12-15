import { minecraftUsernameError } from '../../src/common/minecraftUsername';

describe('minecraftUsernameError', () => {
  it('accepts Minecraft usernames', () => {
    expect(minecraftUsernameError('Steve_123')).toBeNull();
  });

  it('rejects names that are too short, too long or use other characters', () => {
    expect(minecraftUsernameError('ab')).toMatch(/at least 3/);
    expect(minecraftUsernameError('a'.repeat(17))).toMatch(/no more than 16/);
    expect(minecraftUsernameError('steve.alt')).toMatch(/letters, numbers/);
  });

  it('lets an alt keep the name it already has', () => {
    expect(minecraftUsernameError('LongImportedName2024', 'longimportedname2024')).toBeNull();
    expect(minecraftUsernameError('other.name', 'steve.alt')).toMatch(/letters, numbers/);
  });
});
