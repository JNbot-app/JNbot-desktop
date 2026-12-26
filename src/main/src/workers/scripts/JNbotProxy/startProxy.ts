import ProxyServer from '../../bot/proxyV3/ProxyServer';
import { DebugPlugin } from '../../bot/proxyV3/plugins/Recorder';
import type {
  ProxyInfo,
  ProxyOperationResult,
  ProxyStateProvider,
  ProxyStateSnapshot,
} from '../../../../../common/types/proxyApi';
import {
  PROXY_SHARE_MINUTES,
  type JNbotProxyInfo,
  type ProxyShareAccess,
  type ProxyShareInfo,
} from '../../../../../common/proxyShare';
import type { MessageContext } from '../../../../../common/messaging/Messenger';
import { getScriptSettings } from '../../bot/scriptFunctional';
import workerScript from '../../lib/workerScript';

const TAKEOVER_WINDOW_MS = 60_000;
const STATE_TRANSFER_TIMEOUT_MS = 120_000;

function startProxy() {
  const scriptOptions = getScriptSettings('jnbotproxy');
  const port = Number(scriptOptions.port) || 25565;

  const proxy = new ProxyServer({
    proxyPort: port,
    limits: { transferTimeoutMs: STATE_TRANSFER_TIMEOUT_MS },
    resolveBotStateProvider,
  });
  /** Clients admitted to take over a running session; they drive once attached. */
  const takeovers = new Set<string>();
  let armedSessionId: string | undefined;
  let takeoverTimer: ReturnType<typeof setTimeout> | undefined;
  /** Share invites: the first guest to use one owns it until it ends. */
  const shares = new Map<string, ProxyShareInfo & { end: () => void }>();

  /** Bots run in other workers: authenticate the bot, then capture through the app. */
  async function resolveBotStateProvider(
    botId: number,
    token: string,
  ): Promise<ProxyStateProvider | undefined> {
    const authenticated = await workerScript.sendAsync<boolean>(
      'PROXY:VALIDATE_BOT_PROXY',
      { botId, token },
      { timeoutMs: 5_000 },
    );
    if (!authenticated) return undefined;
    return {
      async capture(signal) {
        const snapshot = await workerScript.sendAsync<ProxyStateSnapshot>(
          'PROXY:REQUEST_BOT_STATE',
          { botId },
          { timeoutMs: STATE_TRANSFER_TIMEOUT_MS, signal },
        );
        if (!snapshot) throw new Error(`Failed to capture state for bot ${botId}`);
        return snapshot;
      },
    };
  }

  const sendInfo = () => {
    global.sendToClients('PROXY:INFO', {
      ...(proxy.getInfo() satisfies ProxyInfo),
      shares: [...shares.values()].map(({ end: _end, ...share }) => share),
    } satisfies JNbotProxyInfo);
  };

  const notify = (type: 'success' | 'warning' | 'error', content: string) =>
    global.sendToClients('NOTIFICATION_MESSAGE', { type, content });

  const report = (result: ProxyOperationResult) => {
    if (result.ok) return;
    console.error(`[proxy] ${result.message} (${result.code})`);
    notify('error', result.message);
  };

  const clearTakeover = () => {
    armedSessionId = undefined;
    clearTimeout(takeoverTimer);
    takeoverTimer = undefined;
  };

  // A client joining an armed session (or one logged in as its own account)
  // takes control of it; everyone else gets a session of their own.
  proxy.onAdmission((request) => {
    const armed = armedSessionId && proxy.getSession(armedSessionId);
    const own = [...proxy.sessions.values()].find(
      (s) => s.account.toLowerCase() === request.username.toLowerCase(),
    );
    const session = armed || own;
    if (!session) return;
    if (armed) clearTakeover();
    takeovers.add(request.username);
    return { type: 'join', sessionId: session.id };
  });

  proxy.on('participant', (action, participant, session) => {
    if (action !== 'attached') return;
    if (participant.guest) {
      const share = shares.get(participant.guest);
      notify('success', `${participant.username} joined ${session.account} as a guest`);
      // A joined client waits in configuration until it is synced (watch) or switched to (play).
      const join = share?.access === 'play' ? session.switchTo(participant) : session.sync(participant);
      void join.then(report);
      return;
    }
    if (takeovers.delete(participant.username)) void session.switchTo(participant).then(report);
  });

  proxy.on('driver', ({ driver, session }) => {
    if (driver) notify('success', `${driver.username} is now playing as ${session.account}`);
  });

  proxy.on('reconnect', (session, state) => {
    if (!state) notify('success', `${session.account} reconnected to the server`);
    else if (state.attempt === 1)
      notify('warning', `${session.account} lost connection (${state.reason}). Reconnecting…`);
  });

  proxy.on('session', (action, session) => {
    if (action !== 'ended') return;
    if (armedSessionId === session.id) clearTakeover();
    for (const share of shares.values()) if (share.sessionId === session.id) share.end();
  });

  proxy.on('change', sendInfo);

  const debugPlugin = (sessionId: string) =>
    proxy.getSession(sessionId)?.pluginManager.getPlugin<DebugPlugin>('debug');

  workerScript.onMessage('PROXY:GET_INFO', sendInfo);

  workerScript.onMessage('PROXY:KICK', ({ participantId }: { participantId: string }) => {
    // Kicking a guest also ends their invite, so they cannot rejoin.
    const guest = proxy.getParticipant(participantId)?.guest;
    if (guest) shares.get(guest)?.end();
    proxy.kick(participantId);
  });

  workerScript.onMessage(
    'PROXY:SHARE',
    async (
      { sessionId, access, minutes }: { sessionId: string; access: ProxyShareAccess; minutes: number },
      context: MessageContext,
    ): Promise<string> => {
      const session = proxy.getSession(sessionId);
      if (!session) throw new Error('The proxy session is no longer connected');
      if ((access !== 'watch' && access !== 'play') || !PROXY_SHARE_MINUTES.includes(minutes as never))
        throw new Error('Invalid share options');
      const expiresAt = Date.now() + minutes * 60_000;
      let share: (ProxyShareInfo & { end: () => void }) | undefined;
      const port = await proxy.openGuestPort(sessionId, (username) => {
        if (!share) return 'This invite has ended';
        if (share.guest && share.guest.toLowerCase() !== username.toLowerCase())
          return 'This invite was already used by someone else';
        share.guest = username;
        sendInfo();
        return undefined;
      });
      const timer = setTimeout(() => end(), expiresAt - Date.now()).unref();
      const end = () => {
        clearTimeout(timer);
        port.close();
        if (!shares.delete(port.id)) return;
        workerScript.send('PROXY:SHARE_CLOSED', { shareId: port.id });
        sendInfo();
      };
      try {
        const invite = await workerScript.sendAsync<string>('PROXY:SHARE_OPEN', {
          shareId: port.id,
          port: port.port,
          account: session.account,
          version: session.version,
          access,
          expiresAt,
          origin: context.origin,
        });
        share = { id: port.id, sessionId, access, expiresAt, end };
        shares.set(port.id, share);
        sendInfo();
        return invite;
      } catch (error) {
        end();
        throw error;
      }
    },
  );

  workerScript.onMessage('PROXY:SHARE_REVOKE', ({ shareId }: { shareId: string }) => {
    shares.get(shareId)?.end();
  });

  workerScript.onMessage(
    'PROXY:SWITCH',
    async ({ participantId }: { participantId: string }) => {
      const result = await proxy.switch(participantId);
      report(result);
      return result;
    },
  );

  workerScript.onMessage(
    'PROXY:ARM_SWITCH',
    ({ sessionId }: { sessionId: string }): ProxyOperationResult => {
      const session = proxy.getSession(sessionId);
      const reasons = session
        ? session.switchingCapability.reasons
        : ['The proxy session is no longer connected'];
      if (reasons.length) {
        const result = { ok: false, code: 'switching_unavailable', message: reasons.join('. '), sessionId } as const;
        report(result);
        return result;
      }

      clearTakeover();
      armedSessionId = sessionId;
      takeoverTimer = setTimeout(() => {
        if (armedSessionId !== sessionId) return;
        clearTakeover();
        notify('error', 'No client connected within 60 seconds');
      }, TAKEOVER_WINDOW_MS);
      notify('success', 'Takeover armed. Connect the client within 60 seconds.');
      return { ok: true };
    },
  );

  DebugPlugin.recordFromJoin = Boolean(scriptOptions.recordFromJoin);
  DebugPlugin.onCapturesChanged = () =>
    workerScript.send('PROXY_RECORDINGS_UPDATE');

  workerScript.onMessage('PROXY:START_DEBUG_RECORDING', ({ sessionId }: { sessionId: string }) => {
    debugPlugin(sessionId)?.startDebug();
    sendInfo();
  });

  workerScript.onMessage('PROXY:STOP_DEBUG_RECORDING', ({ sessionId }: { sessionId: string }) => {
    debugPlugin(sessionId)?.stopDebug();
    sendInfo();
  });

  sendInfo();
  void proxy.ready.then(() => workerScript.send('PROXY:LISTENING', { port }));
}

export default startProxy;
