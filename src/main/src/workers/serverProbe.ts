/**
 * Entry of a server probe worker (`scriptName: 'serverProbe'`), spawned by
 * functions/ServerDetector.ts: a throwaway bot joins a server, opens its
 * gamemode menu (or asks /server) and reports what is in it, then leaves.
 */
import { parentPort } from 'worker_threads';
import { createBot, type Bot } from 'mineflayer';
import minecraftData from 'minecraft-data';
import loadChat from 'prismarine-chat';

export interface ServerProbeTask {
  host: string;
  port: number;
  username: string;
  auth: 'offline' | 'microsoft';
  profilesFolder?: string;
  /** From the ping; missing for multi-version servers. */
  protocol?: number;
  /** Versions JNbot supports. */
  versions: string[];
  /** Used when the server's own version is unknown or unsupported. */
  fallbackVersion: string;
}

export interface ServerProbeFindings {
  version: string;
  /** Had to /register past a login plugin. */
  registered: boolean;
  /** The gamemode menu opened from a hotbar item. */
  selector?: { hotbarSlot: number; item: string; menu: string; items: Array<{ slot: number; name: string }> };
  /** Server names from /server. */
  servers?: string[];
}

export type ServerProbeMessage =
  | { serverProbe: 'done'; result: ServerProbeFindings }
  | { serverProbe: 'error'; error: string; premium?: boolean };

class ProbeError extends Error {
  constructor(message: string, readonly premium = false) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Hotbar items that open a gamemode menu, and ones that are something else.
const SELECTOR = /server|game|navigat|selector|modes?\b|play|teleport|compass/i;
const NOT_SELECTOR = /lobby|hub|cosmetic|profile|shop|store|setting|hide|visib|friend|parkour|gadget|collectible|language/i;
// Menu items that are not gamemodes.
const NOT_GAMEMODE = /^(close|back|exit|next|previous|go back|page|info|help|stats?|profile|settings?|shop|store|cosmetics?|lobby selector)\b/i;
const FILLER = /glass_pane|stained_glass|barrier|^air$|light_gray|gray_dye/;

export default async function runServerProbe(task: ServerProbeTask) {
  try {
    post({ serverProbe: 'done', result: await probe(task) });
  } catch (error) {
    post({
      serverProbe: 'error',
      error: error instanceof Error ? error.message : String(error),
      premium: error instanceof ProbeError && error.premium,
    });
  }
}

function post(message: ServerProbeMessage) {
  parentPort?.postMessage(message);
}

function pickVersion(task: ServerProbeTask): string {
  const known = task.protocol
    ? (minecraftData as any).postNettyVersionsByProtocolVersion?.pc?.[task.protocol] ?? []
    : [];
  return known.map((entry: { minecraftVersion: string }) => entry.minecraftVersion)
    .find((version: string) => task.versions.includes(version)) ?? task.fallbackVersion;
}

async function probe(task: ServerProbeTask): Promise<ServerProbeFindings> {
  const version = pickVersion(task);
  let premium = false;
  let signIn = false;
  const bot = createBot({
    host: task.host,
    port: task.port,
    username: task.username,
    auth: task.auth,
    profilesFolder: task.profilesFolder,
    version,
    hideErrors: true,
    // A device-code login would wait for someone to sign in; give up instead.
    onMsaCode: () => {
      signIn = true;
      bot.end('signIn');
    },
  } as Parameters<typeof createBot>[0]);
  // Only premium servers ask an offline client to encrypt.
  if (task.auth === 'offline') bot._client.once('encryption_begin', () => { premium = true; });
  const text = plainText(bot);
  const chat: string[] = [];
  bot.on('messagestr', (message: string) => { chat.push(message); });

  try {
    await new Promise<void>((resolve, reject) => {
      const fail = (reason: string) => {
        if (signIn) reject(new ProbeError(`${task.username} is not signed in to Microsoft in JNbot.`));
        else if (premium) reject(new ProbeError('This is a premium server.', true));
        else reject(new ProbeError(reason ? `The server refused the bot: ${reason}` : 'The server closed the connection.'));
      };
      const timer = setTimeout(() => fail('it did not let the bot in within 30 seconds'), 30_000);
      bot.once('spawn', () => { clearTimeout(timer); resolve(); });
      bot.once('kicked', (reason: unknown) => { clearTimeout(timer); fail(text(reason)); });
      bot.once('end', (reason: string) => { clearTimeout(timer); fail(reason === 'signIn' ? '' : reason); });
      bot.once('error', (error: Error) => { clearTimeout(timer); fail(error.message); });
    });

    // Hotbar items and login prompts arrive just after spawning.
    await sleep(2500);
    const registered = /\/register/i.test(chat.join('\n'));
    if (registered) {
      // A throwaway name, so a throwaway password.
      const password = Math.random().toString(36).slice(2, 12);
      bot.chat(`/register ${password} ${password}`);
      await sleep(2500);
    }

    const selector = await openSelector(bot, text);
    const servers = selector ? undefined : await serverList(bot, chat);
    return { version, registered, ...(selector && { selector }), ...(servers?.length && { servers }) };
  } finally {
    bot.quit();
  }
}

/** Opens the hotbar's gamemode menu and lists what is in it. */
async function openSelector(bot: Bot, text: (value: unknown) => string): Promise<ServerProbeFindings['selector']> {
  const hotbar = bot.inventory.slots.slice(36, 45);
  const named = hotbar.map((item) => (item ? { item, name: text(item.customName) || item.displayName } : undefined));
  const candidates = [
    ...named.flatMap((entry, i) => (entry && SELECTOR.test(entry.name) && !NOT_SELECTOR.test(entry.name) ? [i] : [])),
    ...named.flatMap((entry, i) => (entry?.item.name === 'compass' ? [i] : [])),
  ];
  for (const index of [...new Set(candidates)].slice(0, 3)) {
    bot.setQuickBarSlot(index);
    await sleep(300);
    const opened = waitForWindow(bot, 4000);
    bot.activateItem();
    const window = await opened;
    if (!window) continue;
    const items = window.slots.slice(0, window.inventoryStart).flatMap((item: any) => {
      if (!item || FILLER.test(item.name)) return [];
      const name = text(item.customName);
      return name && !NOT_GAMEMODE.test(name) ? [{ slot: item.slot as number, name }] : [];
    });
    bot.closeWindow(window);
    if (items.length) return { hotbarSlot: index + 1, item: named[index]!.name, menu: text(window.title), items: items.slice(0, 40) };
  }
  return undefined;
}

/** Server names from /server on BungeeCord and Velocity networks. */
async function serverList(bot: Bot, chat: string[]): Promise<string[]> {
  const start = chat.length;
  const opened = waitForWindow(bot, 2500);
  bot.chat('/server');
  const window = await opened;
  if (window) bot.closeWindow(window);
  const reply = chat.slice(start).join('\n');
  const list = /(?:following servers|available servers|servers?)\s*:\s*([^\n]+)/i.exec(reply)?.[1] ?? '';
  return [...new Set(list.split(/[,\s]+/).map((name) => name.trim()).filter((name) => /^[\w-]{2,32}$/.test(name)))].slice(0, 40);
}

function waitForWindow(bot: Bot, timeout: number): Promise<any | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { bot.off('windowOpen', open); resolve(undefined); }, timeout);
    const open = (window: unknown) => { clearTimeout(timer); resolve(window); };
    bot.once('windowOpen', open);
  });
}

/** Chat components (JSON or NBT) and legacy § text as plain text. */
function plainText(bot: Bot) {
  const ChatMessage = (loadChat as any)(bot.registry);
  const strip = (value: string) => value.replace(/§./g, '').trim();
  return (value: unknown): string => {
    if (value == null) return '';
    try {
      return strip(ChatMessage.fromNotch(value).toString());
    } catch {
      return typeof value === 'string' ? strip(value) : '';
    }
  };
}
