import ActiveScripts_ from '../../src/main/src/functions/ActiveScripts';
import { backendMessaging } from '../../src/main/src/messaging';

jest.mock('../../src/main/src/messaging', () => ({
  backendMessaging: {
    messenger: {
      publishToProfile: jest.fn(),
    },
  },
}));

describe('ActiveScripts_', () => {
  let activeScripts: ActiveScripts_;
  let mockQuitScript: jest.Mock;

  beforeEach(() => {
    mockQuitScript = jest.fn();
    const mockScriptHandler: any = {
      publishRuntimeSummary: jest.fn(),
      getRuntime: jest.fn(() => ({
        scriptActionHandler: {
          quitScript: mockQuitScript,
        },
      })),
    };

    activeScripts = new ActiveScripts_(
      {} as any,
      {} as any,
      mockScriptHandler,
      1,
      'jartexnetwork',
    );
  });

  const makeMockScript = (instanceId: number, name = 'test-script', scriptId = 'script-id'): any => ({
    instanceId,
    name,
    scriptId,
    pluginId: scriptId,
    runtimeProfileId: 1,
    runtimeScriptId: instanceId,
    messagingAddress: { type: 'worker', profileId: 1, scriptId: instanceId },
    controls: 3,
    progress: null,
    toString: () => `Script(${name}, ${instanceId})`,
    send: jest.fn(),
  });

  it('moves script through prepare -> addScript -> removeScript and emits lifecycle events', () => {
    const started = jest.fn();
    const ended = jest.fn();
    activeScripts.on('script-started', started);
    activeScripts.on('script-ended', ended);

    const script = makeMockScript(10);
    activeScripts.prepare(script);
    expect(activeScripts.queue.has(script)).toBe(true);

    activeScripts.addScript(script);
    expect(activeScripts.queue.has(script)).toBe(false);
    expect(started).toHaveBeenCalledWith(script);
    expect(backendMessaging.messenger.publishToProfile).toHaveBeenCalledWith(
      1,
      'activeScripts',
      expect.objectContaining({ 10: expect.any(Object) }),
    );

    activeScripts.removeScript(script);
    expect(activeScripts.isActiveScript(10)).toBe(false);
    expect(mockQuitScript).toHaveBeenCalledWith(10);
    expect(ended).toHaveBeenCalledWith(10);

    // Removing an inactive script is a no-op.
    activeScripts.removeScript(script);
    expect(mockQuitScript).toHaveBeenCalledTimes(1);
  });

  it('handles falsy instanceId 0 in getProgress without falling back to all progresses', () => {
    const script0 = makeMockScript(0);
    script0.progress = { current: 5, total: 50 };
    const script1 = makeMockScript(1);
    script1.progress = { current: 10, total: 0 };
    activeScripts.addScript(script0);
    activeScripts.addScript(script1);

    expect(activeScripts.getProgress(0)).toEqual({
      current: 5,
      total: 50,
      eta: undefined,
      instanceId: 0,
    });
    expect(activeScripts.getProgress(1)).toBeNull();
  });
});
