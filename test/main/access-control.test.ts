import EventEmitter from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import AccessControl from '../../src/main/src/functions/AccessControl';
import {
  frameRestriction,
  permitsRestriction,
  remoteRestriction,
} from '../../src/common/remotePermissionPolicy';
import {
  CUSTOM_DEFAULT_REMOTE_PERMISSIONS,
  DEFAULT_REMOTE_PERMISSIONS,
  FULL_REMOTE_PERMISSIONS,
  MANAGE_ACCESS,
  MANAGE_ALT_PASSWORDS,
  MANAGE_PLUGINS,
  MANAGE_PROFILES,
  REMOTE_CAPABILITIES,
  STANDARD_REMOTE_PERMISSIONS,
  USE_ACCOUNTS,
  USE_ACTIVE_BOTS,
  USE_HOST_TOOLS,
  USE_SCRIPTS,
  normalizePermissions,
  permissionPreset,
  remoteAccessCapabilities,
  type ClientPrincipal,
} from '../../src/common/clientPermissions';
import {
  workerBotAddress,
  workerScriptAddress,
  type TransportFrame,
} from '../../src/common/messaging';
import { BackendMessagingSystem } from '../../src/main/src/messaging/BackendMessaging';

const profileId = 7;
const scriptId = 3;
const botAddress = workerBotAddress(profileId, scriptId, 2);

class FakeWorker extends EventEmitter {
  postMessage = jest.fn();
}

function principal(
  permissionMask: number,
  profiles: string[] = ['jartexnetwork'],
): ClientPrincipal {
  return {
    kind: 'remote',
    subjectId: 'remote-test',
    permissions: normalizePermissions({ profiles, permissionMask }),
  };
}

function createHarness(permissionMask: number, profiles?: string[]) {
  const messaging = new BackendMessagingSystem();
  const dispatch = jest.fn(() => ({ accepted: true }));
  const invoke = jest.fn(() => ({ invoked: true }));
  const send = jest.fn(() => true);
  messaging.bindActionDispatcher(dispatch);
  messaging.bindInvokeDispatcher(invoke);
  messaging.bindSendDispatcher(send);
  const remotePrincipal = principal(permissionMask, profiles);
  const settings = {
    shared: {
      devices: [
        {
          id: remotePrincipal.subjectId,
          permissions: remotePrincipal.permissions,
        },
      ],
    },
  };
  const scriptHandler = {
    getRuntime: (runtimeProfileId: number) => {
      if (runtimeProfileId !== profileId) throw new Error('Unknown profile');
      return { profileKey: 'jartexnetwork' };
    },
  };
  new AccessControl(settings as never, scriptHandler as never, messaging);

  const received: TransportFrame[] = [];
  const remote = messaging.registerRemoteClient(
    (frame) => received.push(frame),
    remotePrincipal,
  );
  const worker = new FakeWorker();
  const disposeWorker = messaging.registerWorker(
    worker as never,
    profileId,
    scriptId,
  );

  const receive = (
    type: 'send' | 'request' | 'subscribe',
    event: string,
    to: number,
    data?: unknown,
    correlationId?: string,
  ) =>
    remote.receive({
      envelope: {
        version: 1,
        type,
        event,
        from: remote.address,
        to,
        data,
        correlationId,
      },
    });

  return {
    messaging,
    dispatch,
    invoke,
    send,
    received,
    remote,
    settings,
    worker,
    receive,
    dispose: () => {
      remote.dispose();
      disposeWorker();
    },
  };
}

function subscribeToProfile(harness: ReturnType<typeof createHarness>) {
  harness.receive('subscribe', 'profile:event', harness.remote.address, {
    target: { broadcast: 'profile-clients', profileId },
  });
}

describe('remote active-bot access', () => {
  jest.setTimeout(20000);

  test('denies unlisted application actions unless the device has full access', async () => {
    const denied = createHarness(DEFAULT_REMOTE_PERMISSIONS);
    denied.receive('request', 'client:action', 0, { event: 'FUTURE_ACTION', data: { value: 1 } }, 'future-denied');
    await new Promise((resolve) => setImmediate(resolve));
    expect(denied.dispatch).not.toHaveBeenCalled();
    expect(denied.received[0]?.envelope.error?.code).toBe('PERMISSION_DENIED');
    denied.dispose();

    const full = createHarness(FULL_REMOTE_PERMISSIONS);
    full.receive('request', 'client:action', 0, { event: 'FUTURE_ACTION', data: { value: 1 } }, 'future-allowed');
    await new Promise((resolve) => setImmediate(resolve));
    expect(full.dispatch).toHaveBeenCalledWith('FUTURE_ACTION', { value: 1 }, full.remote.address);
    full.dispose();
  });

  test('routes multi-arg remote invokes and blocks storage channels', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const harness = createHarness(FULL_REMOTE_PERMISSIONS);
    harness.receive('request', 'client:invoke', 0, { channel: 'future-invoke', data: 'code', args: ['code', 'verifier'] }, 'future-invoke');
    await new Promise((resolve) => setImmediate(resolve));
    expect(harness.invoke).toHaveBeenCalledWith('future-invoke', 'code', harness.remote.address, ['code', 'verifier']);
    expect(harness.received[0]?.envelope.data).toEqual({ invoked: true });

    harness.receive('request', 'client:invoke', 0, { channel: 'storage:select', data: 'local' }, 'storage:select');
    await new Promise((resolve) => setImmediate(resolve));
    expect(harness.invoke).toHaveBeenCalledTimes(1);
    expect(harness.received[1]?.envelope.error).toBeDefined();
    harness.dispose();
    warn.mockRestore();
  });

  test('filters live bot/script updates by capability and selected profiles', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    // Custom access with USE_SCRIPTS only hides bots while delivering script updates.
    const scriptsOnly = createHarness(USE_SCRIPTS);
    subscribeToProfile(scriptsOnly);
    scriptsOnly.receive('subscribe', 'inventory', botAddress);
    scriptsOnly.receive('send', 'BOT_ACTION', botAddress, { action: 'chatMessage', data: ['hello'] });
    scriptsOnly.messaging.messenger.publishToProfile(profileId, 'activeScripts', {});
    scriptsOnly.messaging.messenger.publishToProfile(profileId, 'activeBots', [{ botId: 1 }]);
    expect(scriptsOnly.worker.postMessage).not.toHaveBeenCalled();
    expect(scriptsOnly.received).toHaveLength(1);
    expect(scriptsOnly.received[0].envelope.data).toMatchObject({ event: 'activeScripts' });
    scriptsOnly.dispose();

    // Full access ignores empty selected-profile filters like local access.
    const full = createHarness(FULL_REMOTE_PERMISSIONS, []);
    subscribeToProfile(full);
    full.messaging.messenger.publishToProfile(profileId, 'activeBots', [{ botId: 1 }]);
    expect(full.received[0]?.envelope.data).toMatchObject({ profileId, event: 'activeBots' });
    full.dispose();

    warn.mockRestore();
  });

  test('desktop-interactive operations fail immediately with a typed error', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const harness = createHarness(FULL_REMOTE_PERMISSIONS);
    harness.receive('request', 'client:action', 0, { event: 'OPEN_PLUGIN_EXTERNAL', data: 'plugin-id' }, 'external-editor');
    await new Promise((resolve) => setImmediate(resolve));

    expect(harness.dispatch).not.toHaveBeenCalled();
    expect(harness.received[0]?.envelope.error).toMatchObject({
      code: 'UNSUPPORTED_REMOTE',
      name: 'UnsupportedRemoteError',
    });
    harness.dispose();
    warn.mockRestore();
  });

  test('stops bot and MCP_ACTIVITY delivery when permissions are revoked', () => {
    const harness = createHarness(DEFAULT_REMOTE_PERMISSIONS | MANAGE_ACCESS);
    harness.receive('subscribe', 'MCP_ACTIVITY', harness.remote.address, { target: { broadcast: 'clients' } });
    const publishActivity = () =>
      harness.messaging.messenger.publish('MCP_ACTIVITY', { broadcast: 'clients' }, { approvals: [] });

    publishActivity();
    expect(harness.received.map(({ envelope }) => envelope.event)).toEqual(['MCP_ACTIVITY']);

    harness.settings.shared.devices[0].permissions = normalizePermissions({
      profiles: ['jartexnetwork'],
      permissionMask: 0,
    });
    publishActivity();
    harness.worker.emit('message', {
      __messenger: true,
      frame: {
        envelope: {
          version: 1,
          type: 'send',
          event: 'inventory',
          from: botAddress,
          to: harness.remote.address,
          data: [],
        },
      },
    });
    expect(harness.received).toHaveLength(1);
    harness.dispose();
  });

  test('normalizes legacy masks, differentiates presets, and exposes capabilities', () => {
    expect(permissionPreset(DEFAULT_REMOTE_PERMISSIONS)).toBe('standard');
    expect(permissionPreset(FULL_REMOTE_PERMISSIONS)).toBe('full');
    expect(permissionPreset(CUSTOM_DEFAULT_REMOTE_PERMISSIONS)).toBe('custom');
    expect(permissionPreset(0)).toBe('custom');

    // Legacy standard presets (1 and 65) migrate cleanly; custom masks are preserved.
    expect(normalizePermissions({ permissionMask: 1 }).permissionMask).toBe(DEFAULT_REMOTE_PERMISSIONS);
    expect(normalizePermissions({ permissionMask: STANDARD_REMOTE_PERMISSIONS | USE_ACTIVE_BOTS }).permissionMask).toBe(DEFAULT_REMOTE_PERMISSIONS);
    // Standard links made before the password permission keep seeing passwords.
    expect(normalizePermissions({ permissionMask: DEFAULT_REMOTE_PERMISSIONS & ~MANAGE_ALT_PASSWORDS }).permissionMask).toBe(DEFAULT_REMOTE_PERMISSIONS);
    expect(normalizePermissions({ permissionMask: 0 }).permissionMask).toBe(0);
    expect(normalizePermissions({ permissionMask: CUSTOM_DEFAULT_REMOTE_PERMISSIONS }).permissionMask).toBe(CUSTOM_DEFAULT_REMOTE_PERMISSIONS);
    const withoutPasswords = USE_ACCOUNTS | USE_SCRIPTS;
    expect(normalizePermissions({ permissionMask: withoutPasswords }).permissionMask).toBe(withoutPasswords);

    const customCaps = remoteAccessCapabilities(USE_ACCOUNTS | MANAGE_PLUGINS | USE_HOST_TOOLS);
    expect(customCaps).toMatchObject({
      canUseAccounts: true,
      canUseScripts: false,
      canUseActiveBots: false,
      canUsePlugins: true,
      canChangeGlobalSettings: false,
      canManageProfiles: false,
      canManageAccess: false,
      canUseHostTools: true,
    });
    expect(customCaps.can(REMOTE_CAPABILITIES.plugins)).toBe(true);
    expect(customCaps.can(REMOTE_CAPABILITIES.access)).toBe(false);

    const fullCaps = remoteAccessCapabilities(FULL_REMOTE_PERMISSIONS);
    for (const capability of Object.values(REMOTE_CAPABILITIES)) {
      expect(fullCaps.can(capability)).toBe(true);
    }
  });

  test('applies permission updates immediately to active connections without reconnecting', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const harness = createHarness(CUSTOM_DEFAULT_REMOTE_PERMISSIONS);

    harness.receive('request', 'client:action', 0, { event: 'MACRO_CODE', data: 'my-plugin' }, 'macro-req-1');
    await new Promise((resolve) => setImmediate(resolve));
    expect(harness.dispatch).not.toHaveBeenCalled();
    expect(harness.received[0]?.envelope.error?.code).toBe('PERMISSION_DENIED');

    // Grant MANAGE_PLUGINS dynamically
    const updatedPerms = normalizePermissions({
      profiles: ['jartexnetwork'],
      permissionMask: CUSTOM_DEFAULT_REMOTE_PERMISSIONS | MANAGE_PLUGINS,
    });
    harness.settings.shared.devices[0].permissions = updatedPerms;
    harness.messaging.updateRemotePrincipalPermissions(harness.remote.address, updatedPerms);

    harness.receive('request', 'client:action', 0, { event: 'MACRO_CODE', data: 'my-plugin' }, 'macro-req-2');
    await new Promise((resolve) => setImmediate(resolve));
    expect(harness.dispatch).toHaveBeenCalledWith('MACRO_CODE', 'my-plugin', harness.remote.address);
    expect(harness.received[1]?.envelope.data).toEqual({ accepted: true });

    // Revoke accounts dynamically
    const revokedAccountsPerms = normalizePermissions({
      profiles: ['jartexnetwork'],
      permissionMask: MANAGE_PLUGINS,
    });
    harness.settings.shared.devices[0].permissions = revokedAccountsPerms;
    harness.messaging.updateRemotePrincipalPermissions(harness.remote.address, revokedAccountsPerms);

    harness.dispatch.mockClear();
    harness.receive('request', 'client:action', 0, { event: 'ALTS_OF_PROFILE', data: 'jartexnetwork' }, 'alts-req-1');
    await new Promise((resolve) => setImmediate(resolve));
    expect(harness.dispatch).not.toHaveBeenCalled();
    expect(harness.received[2]?.envelope.error?.code).toBe('PERMISSION_DENIED');

    harness.dispose();
    warn.mockRestore();
  });
});

describe('remote permission policy', () => {
  const source = (file: string) => fs.readFileSync(path.join(__dirname, '../../src', file), 'utf8');
  const quoted = (text: string) => [...new Set(text.match(/'[A-Za-z][\w:-]*'/g)?.map((item) => item.slice(1, -1)))];
  const policySource = source('common/remotePermissionPolicy.ts');
  const section = (start: string, end: string) =>
    policySource.slice(policySource.indexOf(start), policySource.indexOf(end));

  test('lists every client action handler, so none is denied by omission', () => {
    const handlers = [
      ...source('main/src/functions/ClientEvents.ts').matchAll(/^ {2}(?:async )?([A-Z][A-Z0-9_]+)\(/gm),
    ].map((match) => match[1]);
    expect(handlers.length).toBeGreaterThan(50);
    const unlisted = handlers.filter(
      (event) =>
        remoteRestriction.clientAction(event) === 'not-listed' &&
        remoteRestriction.profileAction(event) === 'not-listed',
    );
    expect(unlisted).toEqual([]);
  });

  test('alt passwords need both the accounts and the password permission', () => {
    const restriction = remoteRestriction.profileAction('ALT_PASSWORDS');
    expect(permitsRestriction(DEFAULT_REMOTE_PERMISSIONS, restriction)).toBe(true);
    expect(permitsRestriction(USE_ACCOUNTS, restriction)).toBe(false);
    expect(permitsRestriction(MANAGE_ALT_PASSWORDS, restriction)).toBe(false);
    expect(permitsRestriction(USE_ACCOUNTS | MANAGE_ALT_PASSWORDS, restriction)).toBe(true);
    expect(remoteAccessCapabilities(USE_ACCOUNTS).canManageAltPasswords).toBe(false);
  });

  test('a standard QR device may make every request the mobile app makes on connect', () => {
    const mask = DEFAULT_REMOTE_PERMISSIONS;
    for (const event of ['GET_BOOTSTRAP', 'GET_MACROS', 'LLM_STATUS', 'PING']) {
      expect(permitsRestriction(mask, remoteRestriction.clientAction(event))).toBe(true);
    }
    for (const event of ['profile:enable', 'profile:snapshot', 'profiles:runtime-summaries']) {
      expect(permitsRestriction(mask, frameRestriction({ type: 'request', event, to: 0 as never, data: {} }))).toBe(true);
    }
  });

  // Clients gate with frameRestriction + permitsRestriction; the desktop must agree exactly.
  test('the shared client check matches what the desktop accepts', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const envelopes: { type: 'request' | 'send' | 'subscribe'; event: string; to: number; data?: unknown }[] = [
      ...quoted(section('const clientActions', 'const profileActions')).map((event) => ({
        type: 'request' as const, event: 'client:action', to: 0, data: { event },
      })),
      ...quoted(section('const profileActions', 'const clientSubscriptions')).map((event) => ({
        type: 'request' as const, event: 'client:profile-action', to: 0, data: { profileId, event },
      })),
      ...quoted(section('const invokes', 'const sends')).map((channel) => ({
        type: 'request' as const, event: 'client:invoke', to: 0, data: { channel, data: {} },
      })),
      ...[...quoted(section('const sends', 'export const remoteRestriction')), 'shared-update'].map((channel) => ({
        type: 'send' as const, event: 'client:send', to: 0, data: { channel, data: {} },
      })),
      { type: 'send', event: 'client:send', to: 0, data: { channel: 'shared-update', data: { pluginMetadata: {} } } },
      ...['devices', 'MCP_ACTIVITY', 'RECORDINGS', 'macros'].map((event) => ({
        type: 'subscribe' as const, event, to: 0, data: { target: { broadcast: 'clients' } },
      })),
      { type: 'request', event: 'BOT_ACTION', to: botAddress, data: {} },
      { type: 'request', event: 'SCRIPT_CONTROL', to: workerScriptAddress(profileId, scriptId), data: {} },
    ];
    const masks = [
      0,
      DEFAULT_REMOTE_PERMISSIONS,
      CUSTOM_DEFAULT_REMOTE_PERMISSIONS,
      STANDARD_REMOTE_PERMISSIONS | MANAGE_PLUGINS | MANAGE_PROFILES,
      USE_HOST_TOOLS | MANAGE_ACCESS,
      FULL_REMOTE_PERMISSIONS,
    ];
    const mismatches: string[] = [];
    for (const mask of masks) {
      const harness = createHarness(mask);
      envelopes.forEach((envelope, index) => {
        warn.mockClear();
        harness.receive(envelope.type, envelope.event, envelope.to, envelope.data, `parity-${index}`);
        const rejected = warn.mock.calls.some(([message]) => String(message).includes('rejected remote frame'));
        const allowed = permitsRestriction(mask, frameRestriction({ ...envelope, to: envelope.to as never }));
        if (allowed === rejected) mismatches.push(`${mask}: ${JSON.stringify(envelope)}`);
      });
      harness.dispose();
    }
    warn.mockRestore();
    expect(envelopes.length).toBeGreaterThan(200);
    expect(mismatches).toEqual([]);
  });
});
