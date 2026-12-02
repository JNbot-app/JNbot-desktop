/**
 * Profile-specific plugin entry points:
 *
 *  - botExtension → loaded into a bot worker as the last plugin via
 *    `createBotExtension`. Full execution needs a bot/join; this test checks
 *    that the plugin invokes the action runner with the expected arguments.
 *
 * Profile UI extensions are covered by ui-sandbox / ui-extension-host tests.
 */
import { cleanupUserData } from './helpers';

afterAll(cleanupUserData);


// ---------------------------------------------------------------------------
// botExtension
// ---------------------------------------------------------------------------
jest.mock('../../src/main/src/workers/compiler/jsRuntime', () => ({
  runJS: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/main/src/workers/bot/plugin/resolvePluginOptions', () => ({
  resolvePluginOptions: jest.fn(() => ({ message: 'configured' })),
}));

describe('botExtension: action runtime', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { createBotExtension } = require('../../src/main/src/workers/bot/extensions/botExtension.js');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { runJS } = require('../../src/main/src/workers/compiler/jsRuntime');

  test('empty code does not install a plugin', () => {
    expect(createBotExtension(undefined)).toBeNull();
    expect(createBotExtension({ code: '' })).toBeNull();
  });

  test('profile action runs with the normal action arguments and settings', () => {
    const info = { name: 'Profile action', pluginId: 'profile-action', scriptType: 'action', language: 'js' };
    const code = 'async function main(bot, settings, args) { bot.chat(settings.message); }';
    const plugin = createBotExtension({ code, info });
    const bot = { chat: jest.fn() };
    plugin(bot);
    expect(runJS).toHaveBeenCalledWith({
      code,
      scriptInfo: info,
      scriptOptions: { message: 'configured' },
      args: [bot, { message: 'configured' }, []],
      runAsAction: true,
      allowExportedMain: true,
      useWorkerRealm: true,
      extraGlobals: {
        __dirname: expect.any(String),
        __filename: expect.any(String),
      },
    });
  });
});
