import { freshUserData, bootElectron, cleanupUserData } from './helpers';
import Statistics from '../../src/main/src/functions/Stats';
import calcAccountWorth from '../../src/common/accountWorth';

jest.mock('axios', () => ({
  __esModule: true,
  default: { get: jest.fn(async () => null), post: jest.fn(async () => null) },
  get: jest.fn(async () => null),
  post: jest.fn(async () => null),
}));

describe('Statistics', () => {
  let tmpDir: string;
  let mockSettings: any;
  let stats: Statistics;

  beforeEach(() => {
    tmpDir = freshUserData();
    bootElectron(tmpDir);
    (global as any).send = jest.fn();
    (global as any).broadcast = jest.fn();

    mockSettings = {
      bootstrapProfileKey: 'jartexnetwork',
      JNdata: {
        serverList: ['jartexnetwork', 'pikanetwork'],
        servers: {
          jartexnetwork: {
            skyblock: {
              gkits: { kit1: 100 },
              ranks: { vip: { price: 500 } },
            },
          },
        },
      },
      getAltsWithData: jest.fn(() => []),
      NO_SETTINGS_MODE: false,
    };

    stats = new Statistics(mockSettings);
  });

  afterAll(() => {
    cleanupUserData();
  });

  it('tracks account/script counts and accumulates elapsed play and run time', () => {
    stats.addAccount('Player1', false, { joinCount: 5 });
    stats.addAccount('Player1', false, { joinCount: 10 });
    expect(stats.stats.alts.Player1.joinCount).toBe(5);

    stats.incrementBotCount('Player1');
    expect(stats.stats.alts.Player1.joinCount).toBe(6);
    stats.stats.alts.Player1.lastJoined = Date.now() - 5000;
    stats.stopPlayTime('Player1');
    expect(stats.stats.alts.Player1.playTime).toBeGreaterThanOrEqual(4900);
    expect(() => stats.stopPlayTime('NonExistent')).not.toThrow();

    stats.incrementScriptCount('autoFish');
    stats.stats.scripts.autoFish.lastActive = Date.now() - 2000;
    stats.stopRunTime('autoFish');
    expect(stats.stats.scripts.autoFish.runTime).toBeGreaterThanOrEqual(1900);
  });

  it('setStats rejects malformed updates and decreasing script counts', () => {
    const initial = stats.stats;
    stats.setStats({} as any);
    stats.setStats({ alts: {} } as any);
    expect(stats.stats).toBe(initial);

    stats.addScript('script1');
    stats.addScript('script2');
    stats.setStats({
      alts: {},
      scripts: { script1: { activeCount: 1, lastActive: null, runTime: 0 } },
    } as any);
    expect(Object.keys(stats.stats.scripts)).toHaveLength(2);
  });

  it('mobileActivity aggregates valid counters and sanitizes invalid ones', () => {
    stats.stats.alts = {
      bot1: { joinCount: 3, playTime: 60000, lastJoined: null, createdOn: 1 },
      badAlt: { joinCount: -5 as any, playTime: NaN as any, lastJoined: null, createdOn: 2 },
    };
    stats.stats.scripts = {
      s1: { activeCount: 4, lastActive: null, runTime: 1000 },
      badScript: { activeCount: 'invalid' as any, lastActive: null, runTime: 0 },
    };

    expect(stats.mobileActivity()).toMatchObject({
      botsJoined: 3,
      scriptsStarted: 4,
      onlineTime: 60000,
    });
  });

  it('calculates account worth case-insensitively and ignores unknown entries', () => {
    stats.calculateAccountWorth(
      [{ username: 'VIPPlayer', data: { ranks: { skyblock: 'vip' }, gkits: { skyblock: ['kit1'] } } }] as any,
      false,
    );
    expect(stats.stats.jartexnetwork.accountWorth).toBe(600);

    const jndata = {
      prison: { gkits: { miner: 10, warrior: 25 }, ranks: { vip: { price: 100 } } },
      skyblock: { gkits: { farmer: 5 } },
    } as any;
    expect(calcAccountWorth({ Prison: ['miner', 'warrior'], skyblock: ['farmer'] }, { PRISON: 'VIP' }, jndata)).toBe(140);
    expect(calcAccountWorth({ prison: ['unknown'], factions: ['miner'] }, { skyblock: 'vip', prison: '' }, jndata)).toBe(0);
    expect(calcAccountWorth(undefined, undefined, jndata)).toBe(0);
  });
});
