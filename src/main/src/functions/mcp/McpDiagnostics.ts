import fs from 'node:fs';
import type ScriptHandler from '../ScriptHandler';
import type ProfileRuntime from '../ProfileRuntime';
import { LogStatus } from '../../../../common/CommonEnums';
import { logText } from '../../../../common/logText';
import type { ConsoleLogValue } from '../../../../common/mobileClientContract';
import type { FullLogMessage } from '../../types';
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
  // Without a target, look at the plugin that went wrong most recently, else the newest run, else every bot.
  const uiExtensions = scriptHandler.clientEvents?.uiExtensions;
  const problems = [
    ...runtime.consoleHandler.recentProblems(),
    ...(uiExtensions?.recentProblems(runtime.profileKey) ?? []),
  ].sort((a, b) => b.lastAt - a.lastAt);
  const untargeted = !input.runId && !input.pluginId && !input.account;
  if (untargeted) input = { pluginId: problems[0]?.pluginId ?? [...runtime.activeScripts].at(-1)?.pluginId };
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
      : untargeted ? allBots : [];
  if (account && !ownBots.length) throw new Error('That bot is not active.');
  if (untargeted && !input.pluginId && !ownBots.length) return {
    run: null,
    recentlyEditedPlugins: recentlyEdited(scriptHandler),
    hints: ['Nothing is running and nothing failed recently (JNbot may have restarted). Reproduce it yourself: take the plugin the user means (often the one edited last), read it with get_plugin mode "source", start it with run_plugin, then call diagnose_run with its pluginId.'],
  };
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
  const uiDiag = pluginId ? uiExtensions?.getDiagnostics(runtime.profileKey, pluginId) ?? null : null;
  const isUiExtension = Boolean(uiDiag) || scriptHandler.macros.readPluginInfo(pluginId)?.scriptType === 'profileUi';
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

  if (isUiExtension && !run) {
    const info = scriptHandler.macros.readPluginInfo(pluginId);
    const uiErrors = (uiDiag?.errors ?? []).map((error) => ({
      at: new Date(error.at).toISOString(),
      phase: error.phase,
      ...(error.surface ? { surface: error.surface } : {}),
      message: redactMcpValue(error.message),
    }));
    const uiLogs = (uiDiag?.logs ?? []).map((entry) => ({
      at: new Date(entry.at).toISOString(),
      level: entry.level,
      text: redactMcpValue(entry.text),
    }));
    const uiHints: string[] = [];
    if (uiErrors.length) {
      uiHints.push(
        plugin.editable
          ? 'This UI extension reported runtime errors. Read its source with get_plugin mode "source" and fix the cause with save_plugin edits.'
          : 'This UI extension reported runtime errors, and its code is not editable here.',
      );
      if (uiErrors.some((e) => /allowed|host|network/i.test(String(e.message))))
        uiHints.push('A fetch was blocked: add the host to save_plugin network.');
    } else {
      uiHints.push('No runtime errors recorded for this UI extension on this profile yet.');
    }
    const otherProblems = problems
      .filter((problem) => problem.pluginId !== pluginId)
      .slice(0, 5)
      .map((problem) => redactMcpValue({ pluginId: problem.pluginId, name: problem.name, lastMessage: problem.lastMessage }));
    return {
      run: null,
      plugin,
      settings,
      uiExtension: {
        network: info?.network ?? [],
        errors: uiErrors,
        logs: uiLogs,
      },
      ...(otherProblems.length ? { otherProblems } : {}),
      hints: uiHints,
    };
  }

  const repeating = findRepeating(logs);
  const otherProblems = problems
    .filter((problem) => problem.pluginId !== pluginId)
    .slice(0, 5)
    .map((problem) => redactMcpValue({ pluginId: problem.pluginId, name: problem.name, lastMessage: problem.lastMessage }));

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
    logs: collapse(logs.slice(-80)).slice(-40),
    ...(repeating ? { repeating } : {}),
    errors,
    ...(otherProblems.length ? { otherProblems } : {}),
    hints: hints({
      run: Boolean(run),
      pluginId,
      editable: plugin.editable,
      bots,
      lastLogAt,
      errors,
      errorLogs: logs.filter(([, level]) => level === LogStatus.ERROR).length,
      repeating,
    }),
  };
}

/** Log text with numbers blanked, so "waiting 3s" and "waiting 4s" count as the same line. */
const pattern = (message: unknown) => logText(message as ConsoleLogValue).replace(/\d+(\.\d+)?/g, '#').slice(0, 200);

/** Consecutive identical log lines become one entry with times, to keep the response small. */
function collapse(logs: FullLogMessage[]) {
  const result: { message: unknown; level: string; timestamp: number; times?: number; lastAt?: number }[] = [];
  for (const [message, level, , , timestamp] of logs) {
    const last = result.at(-1);
    if (last && last.level === LogStatus[level] && pattern(last.message) === pattern(message)) {
      last.times = (last.times ?? 1) + 1;
      last.lastAt = timestamp;
      last.message = message;
    } else result.push({ message, level: LogStatus[level], timestamp });
  }
  return result.map((entry) => redactMcpValue(entry));
}

/**
 * A plugin stuck in a loop logs the same few lines over and over (retrying a
 * menu, waiting for something). Returns those lines when the latest logs are
 * nothing else.
 */
function findRepeating(logs: FullLogMessage[]) {
  const recent = logs.slice(-30);
  if (recent.length < 10) return undefined;
  const counts = new Map<string, number>();
  for (const [message] of recent) counts.set(pattern(message), (counts.get(pattern(message)) ?? 0) + 1);
  if (counts.size > 3) return undefined;
  const sinceAt = recent[0][4];
  return {
    lines: [...counts.entries()].map(([line, times]) => redactMcpValue({ line, times })),
    forMs: Date.now() - sinceAt,
  };
}

/** Editable plugins, last edited first: the likely candidates when nothing failed recently. */
function recentlyEdited(scriptHandler: ScriptHandler) {
  const { macros } = scriptHandler;
  return macros
    .toList()
    .filter((info) => info.language === 'js' || info.language === 'ts')
    .map((info) => {
      try {
        return { pluginId: info.pluginId, name: info.name, editedAt: fs.statSync(macros.codeFilePath(info.pluginId, info.language)).mtimeMs };
      } catch {
        return null;
      }
    })
    .filter((plugin): plugin is NonNullable<typeof plugin> => plugin !== null)
    .sort((a, b) => b.editedAt - a.editedAt)
    .slice(0, 5)
    .map((plugin) => ({ ...plugin, editedAt: new Date(plugin.editedAt).toISOString() }));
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
  errorLogs: number;
  repeating?: { forMs: number };
}) {
  const result: string[] = [];
  const now = Date.now();
  if (!input.run && input.pluginId)
    result.push('The plugin is not running now; the logs and errors are from its last runs.');
  if (input.run && !input.bots.length) result.push('The run has no bots right now.');
  if (input.run && input.lastLogAt && now - input.lastLogAt > 120_000)
    result.push(`The plugin has logged nothing for ${minutes(now - input.lastLogAt)}: it is probably waiting for something. Check what its bots are doing.`);
  if (input.repeating)
    result.push(`The plugin has logged the same lines for ${minutes(input.repeating.forMs)}: it is stuck retrying something. Look at its bots to see what.`);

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

  if (input.editable && (input.errors.length || input.errorLogs))
    result.push('Read the whole source with get_plugin mode "source" and fix it with save_plugin edits.');
  if (input.pluginId && !input.editable)
    result.push('You cannot change this plugin\'s code. Fix it through its settings, by helping the bot (close a menu, move it, respawn, rejoin) or by restarting the run. If it keeps failing, give the user a short report for the plugin\'s author.');
  if (!result.length) result.push('Nothing looks wrong in the logs. Check the bots\' chat and menus, or watch them with get_bot_state waitFor.');
  return result;
}
