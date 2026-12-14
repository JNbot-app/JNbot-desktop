import ModrinthCatalog from '../../src/main/src/functions/minecraftServer/ModrinthCatalog';
import modrinthApi from '../../src/main/src/functions/minecraft/launcher/ModrinthApiClient';

jest.mock('../../src/main/src/functions/minecraft/launcher/ModrinthApiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
  },
}));

describe('ModrinthCatalog', () => {
  let catalog: ModrinthCatalog;
  const mockedApi = modrinthApi as jest.Mocked<typeof modrinthApi>;

  beforeEach(() => {
    catalog = new ModrinthCatalog();
    jest.clearAllMocks();
  });

  it('assertServerCompatible accepts server-only projects and rejects client-required or server-unsupported ones', () => {
    expect(() =>
      catalog.assertServerCompatible({ id: 'mod-1', title: 'Server Core', server_side: 'required', client_side: 'optional' } as any),
    ).not.toThrow();
    expect(() =>
      catalog.assertServerCompatible({ id: 'mod-2', title: 'HUD Mod', server_side: 'unsupported', client_side: 'required' } as any),
    ).toThrow(/requires a client installation/);
    expect(() =>
      catalog.assertServerCompatible({ id: 'mod-3', title: 'Voice Chat', server_side: 'required', client_side: 'required' } as any),
    ).toThrow(/requires a client installation/);
  });

  describe('resolveVersion', () => {
    const mockProject = {
      id: 'proj-1',
      title: 'Lithium',
      server_side: 'required',
      client_side: 'optional',
    };

    it('throws when requestedVersionId does not match minecraftVersion', async () => {
      mockedApi.get
        .mockResolvedValueOnce(mockProject)
        .mockResolvedValueOnce({
          id: 'ver-123',
          project_id: 'proj-1',
          game_versions: ['1.19.2'],
          loaders: ['fabric'],
        });

      await expect(catalog.resolveVersion('proj-1', '1.20.4', 'ver-123')).rejects.toThrow(
        /is not compatible with Fabric 1.20.4/,
      );
    });

    it('selects release version by default over beta/alpha', async () => {
      mockedApi.get
        .mockResolvedValueOnce(mockProject)
        .mockResolvedValueOnce([
          {
            id: 'ver-beta',
            version_type: 'beta',
            game_versions: ['1.20.4'],
            loaders: ['fabric'],
            files: [{ filename: 'b.jar' }],
          },
          {
            id: 'ver-release',
            version_type: 'release',
            game_versions: ['1.20.4'],
            loaders: ['fabric'],
            files: [{ filename: 'r.jar' }],
          },
        ]);

      const selected = await catalog.resolveVersion('proj-1', '1.20.4');
      expect(selected.id).toBe('ver-release');
    });
  });
});
