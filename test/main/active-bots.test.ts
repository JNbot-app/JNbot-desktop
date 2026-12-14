import ActiveBots_ from '../../src/main/src/functions/ActiveBots';
import '../../src/main/src/messaging';

jest.mock('../../src/main/src/messaging', () => ({
  backendMessaging: {
    messenger: {
      publishToProfile: jest.fn(),
    },
  },
}));

describe('ActiveBots_', () => {
  let activeBots: ActiveBots_;
  let mockSettings: any;
  let mockScriptHandler: any;
  let mockAppSettings: any;

  beforeEach(() => {
    mockAppSettings = {
      ip: 'custom.server.net',
      port: 25577,
      serverIpRotation: false,
      join_delay: 2000,
      join_delay_premium: 1000,
      proxy: {
        enabled: false,
        urls: [],
      },
    };

    mockSettings = {
      getProfileAppSettings: jest.fn(() => mockAppSettings),
      JNdata: {
        data: {
          jartexnetwork: {
            defaultIp: 'play.jartex.fun',
            defaultPort: 25565,
          },
        },
      },
      on: jest.fn(),
    };

    mockScriptHandler = {
      publishRuntimeSummary: jest.fn(),
      getRuntime: jest.fn(() => ({
        workingIps: ['192.168.1.1:25565', '192.168.1.2:25565'],
      })),
    };

    activeBots = new ActiveBots_(
      {} as any,
      mockSettings,
      mockScriptHandler,
      1,
      'jartexnetwork',
    );
  });

  describe('host & proxy resolution', () => {
    it('round-robins workingIps when rotation is enabled and falls back to defaultIp or 0.0.0.0', () => {
      mockAppSettings.serverIpRotation = true;
      expect(activeBots.resolveJoinHost()).toEqual({ host: '192.168.1.1', port: 25565 });
      expect(activeBots.resolveJoinHost()).toEqual({ host: '192.168.1.2', port: 25565 });
      expect(activeBots.resolveJoinHost()).toEqual({ host: '192.168.1.1', port: 25565 });

      mockAppSettings.serverIpRotation = false;
      mockAppSettings.ip = '';
      delete mockAppSettings.port;
      expect(activeBots.resolveJoinHost()).toEqual({ host: 'play.jartex.fun', port: 25565 });

      mockSettings.JNdata.data.jartexnetwork.defaultIp = '';
      expect(activeBots.resolveJoinHost().host).toBe('0.0.0.0');
    });

    it('round-robins proxy URLs and returns an error when enabled with no URLs', () => {
      mockAppSettings.proxy = { enabled: true, urls: [] };
      expect(activeBots.resolveJoinProxy()).toEqual({
        error: 'Proxy rotation is enabled but no proxies are configured.',
      });

      mockAppSettings.proxy = {
        enabled: true,
        urls: ['socks5://proxy1:1080', 'socks5://proxy2:1080'],
      };
      expect(activeBots.resolveJoinProxy()).toEqual({ proxyUrl: 'socks5://proxy1:1080' });
      expect(activeBots.resolveJoinProxy()).toEqual({ proxyUrl: 'socks5://proxy2:1080' });
      expect(activeBots.resolveJoinProxy()).toEqual({ proxyUrl: 'socks5://proxy1:1080' });
    });
  });

  describe('cross-script isolation', () => {
    const scriptA: any = { id: 's-A', runtimeProfileId: 1, runtimeScriptId: 10 };
    const scriptB: any = { id: 's-B', runtimeProfileId: 1, runtimeScriptId: 11 };

    it('updateBotStatus ignores updates from a mismatched script', () => {
      activeBots.addBot({ botId: 3, username: 'Bot3', status: 'online' } as any, scriptA);

      activeBots.updateBotStatus(3, 'paused', scriptB);
      expect(activeBots.getBot(3)?.botInfo.paused).toBeFalsy();

      activeBots.updateBotStatus(3, 'paused', scriptA);
      expect(activeBots.getBot(3)?.botInfo.paused).toBe(true);

      activeBots.updateBotStatus(3, 'resumed', scriptB);
      expect(activeBots.getBot(3)?.botInfo.paused).toBe(true);
    });

    it('removeBotByScript removes only bots owned by that script', () => {
      activeBots.addBot({ botId: 10, username: 'A1', status: 'online' } as any, scriptA);
      activeBots.addBot({ botId: 11, username: 'A2', status: 'online' } as any, scriptA);
      activeBots.addBot({ botId: 12, username: 'B1', status: 'online' } as any, scriptB);

      activeBots.removeBotByScript(scriptA);

      expect(activeBots.getBot(10)).toBeNull();
      expect(activeBots.getBot(11)).toBeNull();
      expect(activeBots.getBot(12)).toBeDefined();
    });

    it('cancelBotJoinRequestsByScript cancels only requests for the targeted script', async () => {
      // First bot granted immediately; subsequent bots queued.
      activeBots.waitForBotJoinRequest(100, scriptA, false);
      const reqA1 = activeBots.waitForBotJoinRequest(101, scriptA, false);
      const reqB1 = activeBots.waitForBotJoinRequest(102, scriptB, false);
      const reqA2 = activeBots.waitForBotJoinRequest(103, scriptA, false);

      activeBots.cancelBotJoinRequestsByScript(scriptA);

      await expect(reqA1).resolves.toEqual({ cancelled: true });
      await expect(reqA2).resolves.toEqual({ cancelled: true });

      // Script B's request remains queued until explicitly cancelled.
      activeBots.cancelBotJoinRequest(102);
      await expect(reqB1).resolves.toEqual({ cancelled: true });
    });
  });

  describe('join queue scheduling', () => {
    it('joinBotNow grants a queued join immediately and re-times the rest', async () => {
      jest.useFakeTimers();
      try {
        const script: any = { id: 's-join-now', runtimeProfileId: 1, runtimeScriptId: 1 };
        for (const botId of [110, 111, 112])
          activeBots.addBot({ botId, username: `bot${botId}`, status: 'queued' } as any, script);

        activeBots.waitForBotJoinRequest(110, script, false);
        const skipped = activeBots.waitForBotJoinRequest(112, script, false);
        activeBots.waitForBotJoinRequest(111, script, false);
        const now = Date.now();

        expect(activeBots.joinBotNow(112)).toBe(true);
        await expect(skipped).resolves.toEqual({ cancelled: false });
        expect(activeBots.getBot(112)?.botInfo.status).toBe('joining');
        expect(activeBots.getBot(111)?.botInfo.joinAt).toBe(now + 2000);
        expect(activeBots.joinBotNow(112)).toBe(false);
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
