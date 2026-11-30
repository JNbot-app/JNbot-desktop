/**
 * Plain-language explanations for low-level network errors (ECONNRESET,
 * ENOTFOUND, ...) that show up in bot logs. Shared by the desktop console and
 * the mobile logs screen.
 */

export type ConnectionErrorPlatform = 'desktop' | 'android' | 'ios';

export interface ConnectionErrorExplanation {
  code: string;
  title: string;
  /** What the error means, phrased for the moment it happened. */
  summary: string;
  /** What the user can try, most likely fix first. */
  steps: string[];
  /** The device (not the server) probably cut the connection: battery/background settings may help. */
  backgroundRelated: boolean;
}

type Phase = 'connecting' | 'online' | 'unknown';

interface Entry {
  title: string;
  meaning: string;
  connecting: string;
  online: string;
  connectingSteps: string[];
  onlineSteps: string[];
  /** Whether a dropped connection while online is usually caused by the device itself. */
  deviceSide: boolean;
}

const CHECK_ADDRESS = 'Double-check the server address for typos (e.g. play.example.net).';
const CHECK_INTERNET = 'Check that this device has a working internet connection.';
const STABLE_NETWORK =
  'Use a stable network: switching between Wi-Fi and mobile data, VPNs or sleep mode drop open connections.';
const RETRY_LATER = 'The server may be restarting or offline. Wait a bit and reconnect.';
const PROXY = 'If you use a proxy, make sure it is online and not blocked by the server.';

const ENTRIES: Record<string, Entry> = {
  ENOTFOUND: {
    title: 'Server address could not be found',
    meaning: 'The address could not be turned into an IP (DNS lookup failed).',
    connecting:
      'This happened while connecting, so the address most likely does not exist: a typo, a wrong domain or a server that shut down.',
    online:
      'The bot was already online, so the address is fine: this device briefly lost its internet or DNS access.',
    connectingSteps: [CHECK_ADDRESS, 'Try the address in Minecraft or a server list website.', CHECK_INTERNET],
    onlineSteps: [CHECK_INTERNET, STABLE_NETWORK],
    deviceSide: true,
  },
  ECONNREFUSED: {
    title: 'Server refused the connection',
    meaning: 'The address exists, but nothing accepted the connection on that port.',
    connecting: 'The server is offline/restarting, or the port is wrong.',
    online: 'The server went offline or is restarting.',
    connectingSteps: [RETRY_LATER, 'Check the port (default is 25565).', PROXY],
    onlineSteps: [RETRY_LATER],
    deviceSide: false,
  },
  ETIMEDOUT: {
    title: 'Connection timed out',
    meaning: 'No response arrived in time.',
    connecting:
      'The server did not answer: it is offline, blocks your IP/proxy, or your network is very slow.',
    online: 'The connection stopped responding, usually because this device lost network access for a while.',
    connectingSteps: [RETRY_LATER, PROXY, CHECK_INTERNET],
    onlineSteps: [STABLE_NETWORK, CHECK_INTERNET],
    deviceSide: true,
  },
  ECONNRESET: {
    title: 'Connection was reset',
    meaning: 'The connection was closed abruptly by the server or something in between.',
    connecting:
      'The server (or its anti-bot protection) closed the connection while joining. Joining too many bots too quickly often causes this.',
    online:
      'The server restarted or kicked the bot without a reason, or the network changed underneath the connection.',
    connectingSteps: [
      'Increase the bot join delay in settings.',
      PROXY,
      RETRY_LATER,
    ],
    onlineSteps: [RETRY_LATER, STABLE_NETWORK],
    deviceSide: true,
  },
  ECONNABORTED: {
    title: 'Connection aborted by this device',
    meaning: 'This device closed the connection while data was still being sent.',
    connecting: 'The connection was aborted while joining, usually due to a network change on this device.',
    online:
      'The device cut the connection, usually because the network changed, the device went to sleep, or the system paused the app.',
    connectingSteps: [CHECK_INTERNET, STABLE_NETWORK],
    onlineSteps: [STABLE_NETWORK],
    deviceSide: true,
  },
  ENETUNREACH: {
    title: 'No network available',
    meaning: 'This device has no route to the internet.',
    connecting: 'This device is offline (airplane mode, no Wi-Fi, or a VPN blocking traffic).',
    online: 'This device lost its network connection.',
    connectingSteps: [CHECK_INTERNET],
    onlineSteps: [CHECK_INTERNET, STABLE_NETWORK],
    deviceSide: true,
  },
};

const ALIASES: Record<string, string> = {
  EAI_AGAIN: 'ENOTFOUND',
  EPIPE: 'ECONNABORTED',
  EHOSTUNREACH: 'ENETUNREACH',
  ENETDOWN: 'ENETUNREACH',
};

const CODE_PATTERN = new RegExp(
  `\\b(${[...Object.keys(ENTRIES), ...Object.keys(ALIASES)].join('|')})\\b`,
);

const BACKGROUND_STEPS: Record<ConnectionErrorPlatform, string | undefined> = {
  android:
    'Android may cut connections to save battery while JNbot is in the background. Allow background activity (battery usage: Unrestricted) for JNbot.',
  ios: 'iOS pauses apps shortly after they leave the screen. Keep JNbot open to keep bots connected.',
  desktop: 'Make sure this computer does not go to sleep while bots are running.',
};

/** Bot error lines are tagged "while connecting" by the worker when the bot never spawned. */
const phaseOf = (text: string): Phase =>
  /while connecting/i.test(text)
    ? 'connecting'
    : /\berror\]:/.test(text)
      ? 'online'
      : 'unknown';

export function explainConnectionError(
  text: string,
  platform: ConnectionErrorPlatform,
): ConnectionErrorExplanation | undefined {
  const match = CODE_PATTERN.exec(text);
  if (!match) return undefined;
  const code = match[1];
  const entry = ENTRIES[ALIASES[code] ?? code];
  const phase = phaseOf(text);

  const summary =
    phase === 'connecting'
      ? `${entry.meaning} ${entry.connecting}`
      : phase === 'online'
        ? `${entry.meaning} ${entry.online}`
        : `${entry.meaning} Right after joining: ${entry.connecting} After being online for a while: ${entry.online}`;

  const backgroundRelated = entry.deviceSide && phase !== 'connecting';
  const background = backgroundRelated ? BACKGROUND_STEPS[platform] : undefined;
  const steps = phase === 'online' ? entry.onlineSteps : entry.connectingSteps;

  return {
    code,
    title: entry.title,
    summary,
    steps: background ? [background, ...steps] : steps,
    backgroundRelated,
  };
}
