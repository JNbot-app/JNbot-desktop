import { EventEmitter } from 'events';
import {
  defaultKickBehaviorConfig,
  KickBehaviorOptions,
} from '../../src/common/CommonEnums';
import BotSession from '../../src/main/src/workers/bot/BotSession';
import BotMachine from '../../src/main/src/workers/bot/statemachines/BotMachine';
import joinGamemode from '../../src/main/src/workers/bot/statemachines/joinGamemode/joinGamemodeBehaviourV3';
import { getKickAction } from '../../src/main/src/workers/bot/controls/kickControl';
import { iterateBots } from '../../src/main/src/workers/scripts/iterateAlts';
import join from '../../src/main/src/workers/bot/join';

jest.mock('../../src/main/src/workers/bot/join', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock(
  '../../src/main/src/workers/bot/statemachines/joinGamemode/joinGamemodeBehaviourV3',
  () => ({
    __esModule: true,
    default: jest.fn(),
    gamemodeMatches: (actual: string | null | undefined, target: string) =>
      typeof actual === 'string' &&
      actual.toLowerCase().replace(/\s+/g, '').includes(target),
  }),
);

jest.mock('../../src/main/src/workers/lib/workerScript', () => ({
  __esModule: true,
  default: {
    onControl: jest.fn(() => jest.fn()),
    setControls: jest.fn(),
    setProgress: jest.fn(),
    showSnackbarWithButtons: jest.fn(),
    stop: jest.fn(),
    send: jest.fn(),
    sendAsync: jest.fn(),
  },
}));

const mockedJoin = join as jest.MockedFunction<typeof join>;
const mockedJoinGamemode = joinGamemode as jest.MockedFunction<
  typeof joinGamemode
>;

function createMockBot(username: string, botId = Math.floor(Math.random() * 10000) + 1) {
  const bot = new EventEmitter() as any;
  let gamemode: string | null = 'lobby';
  bot.username = username;
  bot.botId = botId;
  bot.online = true;
  bot.isOnline = jest.fn(() => bot.online);
  bot.getGamemode = jest.fn(() => gamemode);
  bot.setGamemode = (gm: string | null) => {
    gamemode = gm;
  };
  bot.join = jest.fn(async (target: string) => {
    await mockedJoinGamemode(bot, target);
  });
  bot.end = jest.fn(() => {
    if (!bot.online) return;
    bot.online = false;
    bot.emit('end');
  });
  bot.quit = jest.fn(() => {
    bot.end();
  });
  return bot;
}

describe('Bot Lifecycle & Edge-Case Tests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedJoin.mockReset();
    mockedJoinGamemode.mockReset();
    global.appSettings = {
      delay_between_actions: 0,
      kickBehaviour: defaultKickBehaviorConfig,
    } as any;
    global.log = jest.fn();
    global.send = jest.fn();
  });

  test('session proxy handles property access safely after session closure', async () => {
    const bot = createMockBot('proxy_test_bot', 1);
    mockedJoin.mockResolvedValueOnce(bot);

    const iterator = iterateBots(
      [{ username: 'proxy_test_bot' }] as any,
      {},
      { filter: false },
    );

    const step = await iterator.next();
    const proxy = step.value as any;

    expect(proxy.username).toBe('proxy_test_bot');
    expect(proxy.isOnline?.()).toBe(true);
    expect(proxy.session).toBeDefined();

    await iterator.return();

    expect(proxy.session.closed).toBe(true);
    expect(proxy.isOnline?.()).toBeUndefined();
    expect(proxy.nonExistentProp).toBeUndefined();
    expect('session' in proxy).toBe(true);
    expect('username' in proxy).toBe(false);
  });

  test('BotMachine with a plain bot does not take ownership on stop()', () => {
    const plainBot = createMockBot('plain_bot', 99);
    const machine = new BotMachine([], {
      bot: plainBot,
      options: { username: 'plain_bot' },
    });

    expect((machine as any).ownsSession).toBe(false);

    machine.stop();
    expect(plainBot.session).toBeUndefined();
    expect(plainBot.end).not.toHaveBeenCalled();
  });

  test('resetOnceOnRejoin: true resets once-tasks on reconnect, false preserves completion', async () => {
    const botA1 = createMockBot('bot_a', 1);
    const botA2 = createMockBot('bot_a', 2);
    let runCountA = 0;

    const machineA = new BotMachine(
      [
        {
          name: 'Once task A',
          once: true,
          when: () => true,
          run: () => {
            runCountA++;
          },
        },
      ],
      {
        bot: botA1,
        resetOnceOnRejoin: true,
        delay: 0,
      },
    );
    machineA.start();
    await new Promise((resolve) => setImmediate(resolve));
    expect(runCountA).toBe(1);

    (machineA as any).adoptBot(botA2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(runCountA).toBe(2);
    machineA.stop();

    const botB1 = createMockBot('bot_b', 3);
    const botB2 = createMockBot('bot_b', 4);
    let runCountB = 0;

    const machineB = new BotMachine(
      [
        {
          name: 'Once task B',
          once: true,
          when: () => true,
          run: () => {
            runCountB++;
          },
        },
      ],
      {
        bot: botB1,
        resetOnceOnRejoin: false,
        delay: 0,
      },
    );
    machineB.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(runCountB).toBe(1);

    (machineB as any).adoptBot(botB2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(runCountB).toBe(1);
    machineB.stop();
  });

  test('state object is preserved across reconnects while gamemode join state is reset', () => {
    const bot1 = createMockBot('state_bot', 1);
    const bot2 = createMockBot('state_bot', 2);

    const machine = new BotMachine<{ counter: number; __join_done?: boolean }>(
      [],
      {
        bot: bot1,
        state: { counter: 10, __join_done: true },
        join: { gamemode: 'prison' },
      },
    );

    (machine as any).adoptBot(bot2);

    expect(machine.state.counter).toBe(10);
    expect(machine.state.__join_done).toBeUndefined();
    expect(machine.bot).toBe(bot2);
    machine.stop();
  });

  test('gamemode join exhausts retries after 3 failed attempts and finishes machine', async () => {
    const bot = createMockBot('failing_gm_bot', 1);
    mockedJoinGamemode.mockRejectedValue(new Error('Cannot reach gamemode'));

    let finished = false;
    const machine = new BotMachine([], {
      bot,
      join: { gamemode: 'skyblock' },
      delay: 0,
    }).onFinish(() => {
      finished = true;
    });
    (machine as any).active = true;

    const gamemodeTask = (machine as any).tasks[0];
    const context = { bot, state: machine.state, machine };

    for (let relog = 1; relog <= 3; relog++) {
      await gamemodeTask.run(context);
      expect((machine.state as any).__join_relogs).toBe(relog);
      expect(finished).toBe(false);
    }

    await gamemodeTask.run(context);
    expect(finished).toBe(true);
    expect(global.log).toHaveBeenCalledWith(
      expect.stringContaining('failed to join "skyblock" gamemode after 3 relogs'),
      'error',
    );
    machine.stop();
  });

  test('iterateBots proxy prevents reconnect loop when user task closes over bot variable', async () => {
    const firstBot = createMockBot('first_bot', 10);
    const secondBot = createMockBot('second_bot', 11);
    firstBot.setGamemode(null);
    secondBot.setGamemode(null);

    mockedJoin.mockResolvedValueOnce(firstBot).mockResolvedValueOnce(secondBot);
    mockedJoinGamemode.mockImplementation(async (targetBot: any, target: string) => {
      if (targetBot === firstBot || targetBot.session?.bot === firstBot) {
        throw new Error('firstBot could not reach prison.');
      }
      secondBot.setGamemode(target);
    });

    const iterator = iterateBots(
      [{ username: 'test_alt' }] as any,
      {},
      { filter: false },
    );
    const bot = (await iterator.next()).value as any;

    let joinAttempts = 0;
    let finishReached = false;
    const normalizeGamemode = (g: any) => String(g ?? '').toLowerCase();

    const machine = new BotMachine(
      [
        {
          name: 'Joining gamemode',
          when: () => !normalizeGamemode(bot.getGamemode()).includes('prison'),
          run: async ({ bot: activeBot }) => {
            joinAttempts++;
            await activeBot.join('prison').catch(() => {
              activeBot.quit();
            });
          },
        },
        {
          name: 'Post join task',
          when: () => normalizeGamemode(bot.getGamemode()).includes('prison'),
          run: ({ machine: m }) => {
            finishReached = true;
            m.finish();
          },
        },
      ],
      {
        bot,
        delay: 0,
        stopWhenIdle: true,
      },
    );

    await new Promise<void>((resolve) => machine.onFinish(() => resolve()).start());

    expect(joinAttempts).toBe(2);
    expect(finishReached).toBe(true);
    expect(normalizeGamemode(bot.getGamemode())).toBe('prison');
    await iterator.return();
  });

  test('getKickAction matches plain and JSON kick reasons case-insensitively and reconnect preserves profile/options', async () => {
    global.appSettings.kickBehaviour = {
      rules: [
        { id: '1', kickMessage: 'vpn detected', action: KickBehaviorOptions.SKIP },
        { id: '2', kickMessage: 'already logged on', action: KickBehaviorOptions.PAUSE },
      ],
      defaultAction: KickBehaviorOptions.RETRY,
    };

    expect(getKickAction('Kicked: VPN Detected.')).toBe('skip');
    expect(
      getKickAction(
        JSON.stringify({
          text: '',
          extra: [{ text: 'You are already logged on to this server', color: 'red' }],
        }),
      ),
    ).toBe('pause');
    expect(getKickAction('')).toBe('retry');

    const profile = {
      username: 'FidelityBot',
      host: 'mc.hypixel.net',
      port: 25565,
      auth: 'microsoft',
      proxy: { enabled: true, url: 'socks5://user:pass@127.0.0.1:1080' },
    };
    const joinOptions = {
      login: true,
      gamemode: 'bedwars',
      joinServerTimeout: 12000,
    };

    const bot1 = createMockBot('FidelityBot', 1);
    const bot2 = createMockBot('FidelityBot', 2);
    let capturedKickCb: ((reason: string) => void) | undefined;

    mockedJoin
      .mockImplementationOnce((_prof, opts) => {
        capturedKickCb = opts?.onKick as ((reason: string) => void) | undefined;
        return Promise.resolve(bot1);
      })
      .mockResolvedValueOnce(bot2);

    const session = new BotSession({ profile: profile as any, joinOptions: joinOptions as any });
    await session.open();
    capturedKickCb?.('Connection reset by peer');
    await new Promise((resolve) => setImmediate(resolve));

    expect(mockedJoin).toHaveBeenCalledTimes(2);
    expect(mockedJoin.mock.calls[1][0]).toMatchObject(profile);
    expect(mockedJoin.mock.calls[1][1]).toMatchObject(joinOptions);
    expect(session.bot).toBe(bot2);
    session.close();
  });
});
