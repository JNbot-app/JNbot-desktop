import type ScriptHandler from '../ScriptHandler';
import type ProfileRuntime from '../ProfileRuntime';
import { LogStatus } from '../../../../common/CommonEnums';
import type McpBotBridge from './McpBotBridge';
import type McpPluginService from './McpPluginService';
import { redactMcpValue, sanitizeError } from './security';

type BotReport = {
  account: string;
  status?: string;
  unresponsive?: boolean;
  alive?: boolean;
  stillForMs?: number;
  pathfinding?: { moving: boolean; goal: unknown };
  controls?: string[];
  window?: { title: string | null; openForMs: number | null; items: string[] } | null;
  prompt?: unknown;
  events?: { type: string; timestamp: number; reason?: string; message?: string }[];
  [key: string]: unknown;
};

const BOT_TIMEOUT_MS = 3_000;
const MAX_BOTS = 5;
const minutes = (ms: number) => `${Math.round(ms / 60_000)} min`;

/**
 * Everything needed to explain why a plugin run or bot is stuck: what the bots
 * are doing, recent logs and crashes (with the code around the failing line),
 * the run's settings, and plain-language hints.
 */
export async function diagnoseRun(
  scriptHandler: ScriptHandler,
  bridge: McpBotBridge,
  plugins: McpPluginService,
  runtime: ProfileRuntime,
  input: { runId?: number; pluginId?: string; account?: string },
) {
  const run = input.runId
    ? runtime.activeScripts.getScript(input.runId)
    : input.pluginId
      ? runtime.activeScripts.getScriptsByScriptId(input.pluginId).at(-1) ?? null
      : null;
  if (input.runId && !run) throw new Error('That run is not active any more. Pass pluginId to see its last logs and errors.');

  const allBots = runtime.activeBots.toArray().filter((bot) => bot.botId >= 0 && bot.origin !== 'minecraft');
  const account = input.account?.toLowerCase();
  const ownBots = account
    ? allBots.filter((bot) => bot.username.toLowerCase() === account)
    : run
      ? allBots.filter((bot) => bot.RUNTIME_SCRIPT_ID === run.instanceId)
      : [];
  if (account && !ownBots.length) throw new Error('That bot is not active.');
  const pluginId = run?.pluginId ?? input.pluginId ?? (ownBots[0] && String(ownBots[0].PLUGIN_ID ?? '')) ?? '';

  const bots: BotReport[] = await Promise.all(ownBots.slice(0, MAX_BOTS).map(async (bot) => {
    const base = { account: bot.username, status: bot.status };
    try {
      const report = await Promise.race([
        bridge.diagnoseBot(runtime.profileId, bot.botId),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), BOT_TIMEOUT_MS)),
      ]);
      return { ...base, ...(redactMcpValue(report) as object) };
    } catch (error) {
      return sanitizeError(error) === 'timeout' ? { ...base, unresponsive: true } : { ...base, error: sanitizeError(error) };
    }
  }));

  const logs = runtime.consoleHandler.getAllLogs().filter(([, , , scriptId]) => pluginId && scriptId === pluginId);
  const lastLogAt = logs.at(-1)?.[4];
  const plugin = describePlugin(scriptHandler, runtime.profileId, pluginId);
  const source = plugin.editable ? sourceLines(scriptHandler, pluginId) : undefined;
  const errors = pluginId
    ? runtime.consoleHandler.getErrors(pluginId).slice(-3).map((error) => ({
        at: new Date(error.at).toISOString(),
        message: error.message,
        line: error.line,
        ...(source && error.line ? { code: excerpt(source, error.line) } : {}),
        ...(plugin.editable ? { stack: error.stack?.split('\n').slice(0, 6).join('\n') } : {}),
      }))
    : [];
  let settings: unknown;
  try {
    settings = pluginId ? plugins.getOptions(runtime.profileId, pluginId, run?.presetId).values : undefined;
  } catch {
    settings = undefined;
  }

  return {
    run: run
      ? {
          runId: run.instanceId,
          name: run.name,
          preset: run.presetName,
          runningForMs: Date.now() - run.startTime,
          bots: ownBots.length,
        }
      : null,
    plugin,
    settings,
    bots,
    ...(ownBots.length > MAX_BOTS ? { otherBots: ownBots.slice(MAX_BOTS).map((bot) => ({ account: bot.username, status: bot.status })) } : {}),
    lastLogAt: lastLogAt ? new Date(lastLogAt).toISOString() : null,
    logs: logs.slice(-40).map(([message, level, , , timestamp]) => redactMcpValue({ message, level: LogStatus[level], timestamp })),
    errors,
    hints: hints({ run: Boolean(run), pluginId, editable: plugin.editable, bots, lastLogAt, errors }),
  };
}

function describePlugin(scriptHandler: ScriptHandler, profileId: number, pluginId: string) {
  if (!pluginId) return { pluginId: null, kind: 'unknown', editable: false };
  if (scriptHandler.profileScriptByPluginId(profileId, pluginId))
    return { pluginId, kind: 'profile script', editable: false };
  const info = scriptHandler.macros.readPluginInfo(pluginId);
  if (!info) return { pluginId, kind: 'built-in', editable: false };
  return {
    pluginId,
    name: info.name,
    kind: info.scriptType === 'action' ? 'action' : 'plugin',
    editable: info.language === 'js' || info.language === 'ts',
  };
}

function sourceLines(scriptHandler: ScriptHandler, pluginId: string) {
  const code = (scriptHandler.macros.readPlugin(pluginId) as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code.split('\n') : undefined;
}

function excerpt(lines: string[], line: number) {
  return lines
    .slice(Math.max(0, line - 4), line + 3)
    .map((text, index) => {
      const number = Math.max(1, line - 3) + index;
      return `${number === line ? '>' : ' '}${number}: ${text}`;
    })
    .join('\n');
}

function hints(input: {
  run: boolean;
  pluginId: string;
  editable: boolean;
  bots: BotReport[];
  lastLogAt?: number;
  errors: { message: string; line?: number }[];
}) {
  const result: string[] = [];
  const now = Date.now();
  if (!input.run && input.pluginId)
    result.push('The plugin is not running now; the logs and errors are from its last runs.');
  if (input.run && !input.bots.length) result.push('The run has no bots right now.');
  if (input.run && input.lastLogAt && now - input.lastLogAt > 120_000)
    result.push(`The plugin has logged nothing for ${minutes(now - input.lastLogAt)}.`);

  for (const bot of input.bots) {
    const name = bot.account;
    if (bot.unresponsive) {
      result.push(`${name}'s plugin did not answer within 3 seconds: its code is probably stuck in an endless loop. Only stopping and restarting the run helps.`);
      continue;
    }
    if (bot.status && bot.status !== 'connected') result.push(`${name} is ${bot.status}, not connected.`);
    if (bot.alive === false) result.push(`${name} is dead; respawning it may get the plugin going again.`);
    const still = bot.stillForMs ?? 0;
    if (bot.pathfinding?.moving && still > 30_000)
      result.push(`${name} has been trying to walk somewhere for ${minutes(still)} without moving: its path is probably blocked.`);
    if (bot.window && (bot.window.openForMs ?? 0) > 60_000)
      result.push(`${name} has had the menu "${bot.window.title}" open for ${minutes(bot.window.openForMs!)}: the plugin may be waiting for another menu or a click that did not happen.`);
    if (bot.prompt) result.push(`The server is showing ${name} a prompt (for example a captcha or a sign); the plugin may be waiting on it.`);
    if (!bot.pathfinding?.moving && !bot.controls?.length && !bot.window && still > 300_000)
      result.push(`${name} has stood still for ${minutes(still)}: the plugin is probably waiting for something (a chat reply, a menu, a cooldown).`);
    const recent = bot.events?.filter((event) => ['kicked', 'disconnect', 'death', 'error'].includes(event.type) && now - event.timestamp < 10 * 60_000);
    for (const event of recent ?? [])
      result.push(`${name}: ${event.type} ${minutes(now - event.timestamp)} ago${event.reason || event.message ? `: ${event.reason ?? event.message}` : ''}.`);
  }

  const error = input.errors.at(-1);
  if (error) result.push(`Last crash: ${error.message}${error.line ? ` (line ${error.line})` : ''}.`);
  if (input.pluginId && !input.editable)
    result.push('You cannot change this plugin\'s code. Fix it through its settings, by helping the bot (close a menu, move it, respawn, rejoin) or by restarting the run. If it keeps failing, give the user a short report for the plugin\'s author.');
  if (!result.length) result.push('Nothing looks wrong. Ask the user what they expected to happen and compare it with the logs.');
  return result;
}
