import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { createMcpHandler, InMemoryServerEventBus, McpServer, ResourceTemplate } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { toNodeHandler } from '@modelcontextprotocol/node';
import type {
  McpActivitySnapshot,
  McpApprovalRequest,
  McpAuditEvent,
  McpBotTarget,
  McpCapability,
  McpClientGrant,
  McpOperation,
  McpStatus,
} from '../../../../common/mcp';
import { JNBOT_MCP_RELAY_ORIGIN, McpInputError } from '../../../../common/mcp';
import type { ClientPermissions, McpPermission } from '../../../../common/clientPermissions';
import {
  DEFAULT_REMOTE_PERMISSIONS,
  defaultMcpPermissions,
  normalizePermissions,
} from '../../../../common/clientPermissions';
import { validatePluginOptionSchema } from '../../../../common/pluginOptions';
import { findPresetId, PRESET_OPTION } from '../../../../common/pluginPresets';
import type { Device, FullLogMessage } from '../../types';
import type ScriptHandler from '../ScriptHandler';
import type Macros from '../Macros';
import type { BuildSpec } from '../../../../common/builder/spec';
import McpStorage from './McpStorage';
import McpBotBridge from './McpBotBridge';
import McpPluginInstaller from './McpPluginInstaller';
import McpPluginService from './McpPluginService';
import McpOperations from './McpOperations';
import McpRelayClient, { type PairingFrame } from './McpRelayClient';
import McpNotes from './McpNotes';
import McpChanges from './McpChanges';
import McpProfiles, { type AltsInput, type ProfileInput } from './McpProfiles';
import { detectServer } from '../ServerDetector';
import { applyServerDetection, type DetectServerInput, type ServerDetectionDraft } from '../../../../common/serverDetection';
import { diagnoseRun } from './McpDiagnostics';
import McpRecordings, { type ReadRecordingArgs } from './McpRecordings';
import McpMarketplace, { type MarketSearchArgs } from './McpMarketplace';
import { backendMessaging } from '../../messaging';
import { consumeRateLimit, redactMcpValue, sanitizeError } from './security';
import { PLUGIN_API_TYPES } from '../../../../common/pluginApiTypesSource';
import { PLUGIN_AUTHORING_GUIDE, PLUGIN_FULL_EXAMPLES } from '../../../../common/pluginAuthoringGuideSource';
import {
  JNBOT_MCP_CONTEXT,
  JNBOT_REFERENCE_SECTION_IDS,
  JNBOT_REFERENCE_SECTION_MARKERS,
  type JnbotReferenceSection,
} from '../../../../common/pluginMcpReferenceSource';
import {
  createMcpTools,
  type McpClientContext,
  type McpPack,
  type McpToolDefinition,
  MOVE_ACTION_MAP,
  INTERACTION_ACTION_MAP,
  INVENTORY_ACTION_MAP,
} from './McpTools';

export type { McpClientContext, McpPack, McpToolDefinition } from './McpTools';

interface PendingApproval {
  clientId: string;
  execute: () => Promise<unknown>;
  args: Record<string, unknown>;
}

const MAX_BODY_BYTES = 1024 * 1024;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 120;
const READ_TIMEOUT_MS = 5_000;
export const MCP_INSTRUCTIONS = `JNbot runs Minecraft bots ("alts") for the user. These tools let you see and control them, write plugins, and set up automations.

Talking with the user (most important):
- The user is usually not technical. Write as you would to a friend who plays Minecraft but does not code: short sentences, everyday words, no code, JSON, ids or tool names in your messages unless they ask for them.
- Use the words the app shows: profile/server name (the "name" from get_jnbot_context, not the profileKey), alt names, plugin and action names, chain names. Translate tool terms: an operation is "the change"; a run is "the plugin that's running"; options or settings are "settings"; a pluginId is just the plugin's name; awaiting_approval means "waiting for you to approve it in JNbot under AI Assistants → Approvals".
- Find out what you can before asking: look up profiles, alts, plugins, actions, settings and automations yourself. Only ask about what you really cannot decide.
- When you must ask, ask one thing at a time, in one plain sentence, and give 2–4 concrete choices with the one you suggest first, e.g. "Should it run on all 12 alts, or only the ones tagged Farmers?". Never ask the user for ids, option ids, regexes, cron syntax or code.
- Suggest sensible defaults instead of asking about every detail, and say what you picked so they can change it.
- Before anything that deletes something, stops a running plugin, disconnects bots, or affects many alts at once, say in one sentence what will happen and wait for a yes.
- When you are done, say in one or two sentences what changed and where to find it in the app (Plugins, Dashboard for chains/cooldowns/schedules, Triggers). If something failed, explain it simply and say what you will try next or what they can do.
- Times you show and accept are the user's local time (see "now" in get_plugin mode "automations"). Say "tomorrow at 9:00" or "in 2 hours", not timestamps.

What you can and cannot do:
- You can only use the tools listed here. You cannot change JNbot itself: its screens, buttons, menus, settings pages or features. Never suggest that the app should be changed, redesigned or extended, and never tell the user to "add a feature".
- When a request is not simple, solve it with what exists, in this order: 1) an existing plugin, action, chain, trigger, schedule, cooldown or preset; 2) one from the marketplace (get_marketplace); 3) a chain's setup code or options; 4) a new plugin or action you write with save_plugin. Combine these when needed.
- If none of that can do it, say plainly which part is not possible and offer the closest thing that is. Do not invent features, settings or tools, and do not ask the user to wait for an app update.

What things are, in app words:
- Profile: one Minecraft server setup with its own alts, settings and automations.
- Plugin: a program that does a job (for example farming); action: a small plugin that does one thing on one connected bot, used as a step in chains and triggers.
- Chain: a list of actions that runs, step by step, on each selected alt in turn. Setup code (optional JavaScript) can tune the chain for each alt before the steps run.
- Trigger: "when something happens to a bot (a chat message, a kick, low health…), do something".
- Cooldown: a timer a plugin sets (for example a kit that can be claimed once a day). It shows when the plugin is worth running again, and can run it automatically when it is ready ("auto-run").
- Schedule: runs a plugin or chain at a set time, once or repeating.
- Preset: a saved set of settings for a plugin, picked per run.

How to use the tools:
- Use stable { profileKey, account } bot targets from get_jnbot_context. When a user names an alt that is not an active bot, call get_jnbot_context with its profileKey and accountQuery before asking the user for the account name; stored alts belong to profiles. Use the returned account with join_bot.
- Writes return an operationId immediately; call get_operation until it is terminal and never resubmit a pending write. Internal numeric IDs do not exist in this API.
- To react to the game (a server reply, a kick, a window opening) call wait_for_event instead of polling get_bot_state; get_bot_state with include ["events"] explains recent kicks, deaths and disconnects. leave_bot, send_bot_chat and run_plugin action mode accept accounts (["*"] = every active bot).
- Automations: get_plugin mode "automations" lists a profile's triggers, chains (with setup code and their own options), cooldowns (when each is ready), schedules and alt tags. save_automation creates, updates or deletes each kind. Run a chain with run_plugin pluginId "chain:<id>". A chain's own option values are read and written with get_plugin / save_plugin mode "options" and pluginId "chain:<id>".
- Prefer a chain's setup code over writing a new plugin when the user only wants to tweak how existing steps behave (change a step's settings, skip a step, run a step when the inventory is full). Read the ChainAPI in get_jnbot_reference section "pluginApi" first.
- "Run it every day at 8" is a schedule; "run it again as soon as it's ready" is turning on auto-run on its cooldown.
- Plugin options can have presets: read them with get_plugin mode "options", write one with save_plugin mode "options" and preset, and run one with run_plugin preset.
- Profiles: get_profile lists every profile (also ones that are not open) and shows one's server, gamemodes, ranks and gkits, join methods and dashboard plugins. save_profile creates, copies or edits one; read it first and change only what the user asked. Profiles from the marketplace or a share link are read-only because updates replace them: offer an editable copy (copyFrom) instead.
- Marketplace: get_marketplace searches plugins, bundles, profiles, chains and triggers other users shared, and shows one with its code. Look there before writing something new, and read similar items as examples for how to write a plugin or chain. Say what you found and ask before installing it with install_marketplace_item. A server with a marketplace profile is installed from there instead of being created with save_profile.
- New server: call detect_server with its address first. A bot joins, opens the gamemode menu (or asks /server) and returns gamemodes with join methods, the version and whether it is premium; pass them to save_profile. For a premium server it asks for a premium alt (account) to look with.
- Alts: get_alts lists a profile's alts, ranks, gkits and tags; save_alts adds, edits or removes alts and creates, edits or deletes tags (all or nothing). You cannot see or set passwords; tell the user to enter them in JNbot. Confirm before removing alts. To import many alts at once (a pasted list or file), write and run a plugin that calls script.requestAltUpdate; JNbot asks the user to confirm.
- Profile settings (version, join delays, proxy, kick rules…): get_profile shows them under appSettings; save_app_settings changes the user's own values. The profile's defaults (save_profile appSettingsDefaults) only apply where the user changed nothing.

Plugin workflow: when the user asks to create or change a plugin or action, first call get_plugin with mode "authoring" and get_jnbot_reference for any API section you do not know. Infer options for user-adjustable behaviour and include optionSchema with the source. Then call save_plugin; do not merely provide source code. Use scriptType "action" only for an action with async function main(bot, settings, args = []).

Do not guess how a server looks: a plugin that reads a menu, chat message, scoreboard or sign must match the server's real format (for example how /ah shows item names, prices and sellers). Check notes and the reference first. If the format is still unknown and you cannot safely assume it, do not write a plugin that guesses or tries to handle every possible format. Ask once: "I don't know how <thing> looks on <server>. Can I join with <alt> and look myself, or can you tell me or show me?" If the user said not to join with a bot, ask them for the details instead; if they want you to continue anyway, write it with the simplest assumption and say what you assumed.
- Looking is read-only: join, go where needed, open the menu or run the read-only command, and read it with get_bot_state or inspect_world. Never click items, buy, sell, bid, confirm, trade, drop or use anything while looking; close the menu when done. If a step to get there could cost something (a paid warp, a confirm screen), ask first.
- Join with an alt the user already picked for this server (see notes). Otherwise ask which alt to use once, and save it with save_note (key "alt for testing") so you do not ask again.
- Save what you learned (the menu title, how a row or item lore is laid out, example values) with save_note, then write the plugin for exactly that format, and test it against the real server. To change an existing plugin, send only edits (find/replace) with its pluginId instead of the whole source. Poll get_operation and tell the user, in plain words, that the plugin was added (or is waiting for their approval). Then test it: start it with run_plugin (it returns the runId), and use diagnose_run to read its logs and errors and fix what fails.

Plugins from recordings: a recording (a plugin with language "recording") is the user doing a task by hand; replaying it repeats the exact moves, which breaks as soon as anything is somewhere else. When the user wants a plugin from one:
- Read it with read_recording (never get_plugin source). Start with the summary: what was done to which kinds of blocks, mobs, menus and items, which actions repeat (loop), how targets were grouped and picked, how far the player went, and the world and inventory before and after. Read the timeline or the steps of a moment only for what the summary leaves open, and other takes to see what stays the same between examples.
- Find the goal and the rule behind it, not the coordinates: which kinds of things were targeted (and which similar ones were left alone), how the next target was picked (usually the nearest), when the player stopped (nothing left, inventory full, a count, a time), and what came before or after (a command, a menu, a tool). Menus are found by title and item name, never by slot number. If the recording stopped while there was still work nearby, it was cut short: do not copy where it ended.
- Turn what can change into options with the recorded values as defaults: target block, mob or item types (including related kinds, like other log or ore types, when unsure), search radius (a bit beyond how far the player went), commands, menu titles, item names, counts and delays.
- Write it as a BotMachine with one task per repeated action, guarded on what the bot sees (a target nearby, a menu open, the inventory), using bot.findBlockGroups, bot.goto and bot.mine for the world. Say in one or two plain sentences what the plugin will do and what you assumed, then save and test it as in the plugin workflow.

When a plugin, script or bot is stuck, shows errors or is not working:
- You can see everything yourself: the plugins, their code, logs, crashes and the bots. Never ask the user to paste code, errors or logs; start with diagnose_run.
- diagnose_run with only profileKey picks what failed most recently (recentProblems in get_jnbot_context; crashes are kept across restarts), else the running plugin or the online bots. It returns the logs, crashes with the code around the failing line, the settings and what each bot is doing (open menu, recent chat, kicks and deaths, moving or standing still).
- Nothing failed recently: reproduce it. Take the plugin the user means (recentlyEditedPlugins helps), start it with run_plugin and call diagnose_run with its pluginId.
- First the logs: an error usually explains itself. For a code error in an editable plugin, read the whole source with get_plugin mode "source", explain the cause in plain words and save the fix with save_plugin edits.
- No error, but the logs repeat or stop: the plugin is waiting for something. Look at the bot while it is stuck: its open menu, chat (server messages often explain it), inventory and events with get_bot_state, the world with inspect_world, and wait_for_event to see what happens next. Then compare with what the code expects.
- Fix the cause with the smallest change: help the bot (close a menu, respawn, move it, rejoin), change a setting with save_plugin mode "options", or restart the run. Only edit the code when the plugin is editable and the code is wrong.
- Some plugins (profile scripts and built-ins) are not editable. Never offer to change their code; use settings and the bot tools, and if it is a bug in the plugin, give the user a short, plain report they can send to its author: what they ran, what happened and the last error.
- After a fix, check again with diagnose_run or wait_for_event that it works.

Memory and history:
- notes in get_jnbot_context are facts saved in earlier conversations about that server. When you learn something that will help next time (a command, a warp, how a menu works, what gets alts kicked, a preference of the user), save it with save_note. Keep notes short, update instead of duplicating, and never save passwords or keys.
- list_changes shows what assistants changed (plugins, settings, automations, profiles, alts); revert_change undoes one. Use it when the user wants something back the way it was.

${JNBOT_MCP_CONTEXT}`;

export function serializeMcpRunLogs(logs: FullLogMessage[], limit = 200) {
  return logs.slice(-Math.min(Math.max(limit, 1), 500)).map(
    ([message, level, scriptName, runId, timestamp]) =>
      redactMcpValue({ message, level, scriptName, runId, timestamp }),
  );
}

export function asStructuredContent(result: unknown): Record<string, unknown> {
  return result !== null && typeof result === 'object' && !Array.isArray(result)
    ? (result as Record<string, unknown>)
    : { result: result ?? null };
}

/** Stateless Streamable HTTP MCP endpoint backed by normal JNbot clients. */
/** `["*"]` (or any list containing it) grants every profile; a grant needs at least one profile. */
export function profileGrant(profileKeys: string[]): '*' | string[] {
  if (profileKeys.includes('*')) return '*';
  const keys = [...new Set(profileKeys.filter(Boolean))];
  if (!keys.length) throw new Error('Choose at least one profile.');
  return keys;
}

export class McpManager {
  private readonly storage = new McpStorage();
  private readonly botBridge: McpBotBridge;
  private readonly pluginInstaller: McpPluginInstaller;
  private readonly plugins: McpPluginService;
  private readonly operations = new McpOperations(() => this.emitActivity());
  private readonly pending = new Map<string, PendingApproval>();
  private readonly audit: McpAuditEvent[] = [];
  private readonly rateWindows = new Map<string, number[]>();
  private readonly activeClientIds = new Set<string>();
  private readonly relayPairings = new Map<string, PairingFrame>();
  private readonly relayClient: McpRelayClient;
  private readonly notes: McpNotes;
  private readonly changes: McpChanges;
  private readonly profiles: McpProfiles;
  private readonly recordings: McpRecordings;
  private readonly marketplace = new McpMarketplace(() => this.scriptHandler.clientEvents.shares);
  /** Delivers resource updates to clients listening with `subscriptions/listen`. */
  private readonly bus = new InMemoryServerEventBus();
  private readonly fingerprints = new Map<string, string>();
  private watchTimer?: NodeJS.Timeout;
  private relayConnected = false;
  private server?: http.Server;
  private endpoint?: string;
  private mode: McpStatus['mode'] = 'off';
  private sessionStartedAt?: number;
  private readonly docs: string;

  private pendingBuild?: BuildSpec;

  constructor(
    private readonly scriptHandler: ScriptHandler,
    private readonly macros: Macros,
  ) {
    this.botBridge = new McpBotBridge(scriptHandler);
    this.pluginInstaller = new McpPluginInstaller(macros, this.storage.directory);
    this.plugins = new McpPluginService(scriptHandler);
    this.notes = new McpNotes(this.storage.directory);
    this.profiles = new McpProfiles(scriptHandler);
    this.recordings = new McpRecordings(
      (id) => scriptHandler.automationService.get(id),
      (id) => scriptHandler.automationService.takesDir(id),
    );
    this.changes = new McpChanges(this.storage.directory, macros, this.plugins, this.profiles.snapshotters);
    this.docs = `${PLUGIN_AUTHORING_GUIDE}\n\n${PLUGIN_API_TYPES}`;
    this.relayClient = new McpRelayClient(
      this.storage,
      () => this.endpoint,
      (frame) => this.requestRelayPairingApproval(frame),
      (connected) => {
        this.relayConnected = connected;
        this.emitActivity();
      },
      (clientId) => this.clientById(clientId),
    );
    // AI access stays on across restarts, so connected assistants keep working.
    const { autoStart } = this.storage;
    if (autoStart) {
      this.enable(autoStart).catch((error) => console.error('[MCP] Auto start failed:', error));
    }
  }

  // ===========================================================================
  // Accessors for Tool Handlers
  // ===========================================================================

  getBotBridge(): McpBotBridge {
    return this.botBridge;
  }

  getOperations(): McpOperations {
    return this.operations;
  }

  getMacros(): Macros {
    return this.macros;
  }

  getPluginService(): McpPluginService {
    return this.plugins;
  }

  // ===========================================================================
  // Status & Snapshots
  // ===========================================================================

  status(): McpStatus {
    return {
      enabled: Boolean(this.server?.listening),
      mode: this.server?.listening ? this.mode : 'off',
      endpoint: this.endpoint,
      remoteEndpoint: this.mode === 'remote' ? `${JNBOT_MCP_RELAY_ORIGIN}/i/${this.storage.installationId}/mcp` : undefined,
      sessionStartedAt: this.sessionStartedAt,
      connectedClients: this.activeClientIds.size,
      relayConnected: this.relayConnected,
    };
  }

  snapshot(): McpActivitySnapshot & { operations: McpOperation[] } {
    const operations = this.operations.list();
    const byId = new Map(operations.map((operation) => [operation.operationId, operation]));
    return {
      status: this.status(),
      clients: this.clients().map((client) => this.publicClient(client)),
      approvals: this.approvals(),
      // History rows follow their operation, so the replay shows how each call ended.
      audit: [...this.audit].reverse().map((event) => {
        const operation = byId.get(event.id);
        if (!operation) return event;
        const done = ['succeeded', 'failed', 'denied', 'cancelled'].includes(operation.status);
        return {
          ...event,
          summary: operation.summary,
          result: operation.status === 'succeeded' ? 'success' : done ? 'error' : 'pending',
          error: operation.error?.message,
          output: operation.result === undefined ? undefined : JSON.stringify(operation.result).slice(0, 2_000),
          durationMs: done ? operation.updatedAt - operation.acceptedAt : undefined,
        };
      }),
      operations,
    };
  }

  // ===========================================================================
  // Server Lifecycle Management
  // ===========================================================================

  async enable(mode: 'local' | 'remote' = 'local') {
    if (this.server?.listening) {
      return { status: this.status(), endpoint: this.endpoint! };
    }

    this.mode = mode;
    this.server = http.createServer((request, response) => void this.handleHttp(request, response));
    this.server.requestTimeout = 10_000;
    this.server.headersTimeout = 10_000;

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', resolve);
    });

    const address = this.server.address();
    if (!address || typeof address === 'string') {
      throw new Error('MCP port unavailable.');
    }

    this.endpoint = `http://127.0.0.1:${address.port}/mcp`;
    this.sessionStartedAt = Date.now();
    this.storage.autoStart = mode;
    this.writeRuntimeDiscovery();

    if (mode === 'remote') {
      this.relayClient.start();
    }
    this.watchTimer = setInterval(() => this.publishResourceUpdates(), 2_000);

    this.emitActivity();
    return { status: this.status(), endpoint: this.endpoint };
  }

  async disable(): Promise<McpStatus> {
    this.storage.autoStart = undefined;
    return this.stop();
  }

  private async stop(): Promise<McpStatus> {
    const server = this.server;
    this.server = undefined;
    this.endpoint = undefined;
    this.mode = 'off';
    this.sessionStartedAt = undefined;
    this.removeRuntimeDiscovery();
    clearInterval(this.watchTimer);
    this.fingerprints.clear();
    this.relayClient.stop();
    this.relayConnected = false;
    this.pending.clear();
    this.operations.cancelAll();
    await this.botBridge.stopClientSessions();

    if (server?.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    this.activeClientIds.clear();
    this.emitActivity();
    return this.status();
  }

  async emergencyStop(): Promise<McpStatus> {
    this.botBridge.emergencyStop();
    return this.disable();
  }

  close(): void {
    // Quitting keeps the auto start choice.
    void this.stop();
  }

  // ===========================================================================
  // Client Management & Authentication
  // ===========================================================================

  createClient(input: { name: string; provider: McpClientGrant['provider']; profileKeys: string[] }) {
    const profiles = profileGrant(input.profileKeys);
    const device = this.scriptHandler.deviceHandler.createDevice(input.name, {
      profiles,
      permissionMask: DEFAULT_REMOTE_PERMISSIONS,
      mcp: { ...defaultMcpPermissions(), enabled: true },
    });
    const client = this.clientFromDevice(device);
    this.emitActivity();

    return {
      client: this.publicClient(client),
      token: device.token,
      endpoint: this.endpoint,
      stdio: this.stdioConfiguration(device.token),
    };
  }

  updateClient(clientId: string, update: Partial<McpClientGrant>) {
    const device = this.deviceById(clientId);
    if (!device) throw new Error('Client not found.');

    const permissions = normalizePermissions({
      ...device.permissions,
      profiles: update.profileKeys ? profileGrant(update.profileKeys) : device.permissions.profiles,
      mcp: this.permissionsFromLegacy(update, device.permissions),
    });

    this.scriptHandler.deviceHandler.updateDevice(clientId, {
      name: update.name?.slice(0, 80) ?? device.name,
      permissions,
    });
    this.emitActivity();
    return this.publicClient(this.clientById(clientId)!);
  }

  rotateClientToken(clientId: string) {
    const token = this.scriptHandler.deviceHandler.rotateToken(clientId);
    if (!token) throw new Error('Client not found.');
    return { token, endpoint: this.endpoint, stdio: this.stdioConfiguration(token) };
  }

  async testClient(clientId: string) {
    const client = this.clientById(clientId);
    if (!this.endpoint || !client) {
      return { ok: false, message: 'Client or endpoint is unavailable.' };
    }

    try {
      const headers = {
        authorization: `Bearer ${client.token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      };

      let response = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          ...headers,
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'server/discover',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'test',
          method: 'server/discover',
          params: {
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientInfo': { name: 'JNbot test', version: app.getVersion() },
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
        signal: AbortSignal.timeout(5_000),
      });

      let body = await this.mcpResponseBody(response) as {
        result?: {
          serverInfo?: { name?: string };
          protocolVersion?: string;
          supportedVersions?: string[];
          _meta?: { 'io.modelcontextprotocol/serverInfo'?: { name?: string } };
        };
      } | null;

      let protocolVersion = body?.result?.supportedVersions?.includes('2026-07-28')
        ? '2026-07-28'
        : body?.result?.protocolVersion;
      let serverName = body?.result?._meta?.['io.modelcontextprotocol/serverInfo']?.name ?? body?.result?.serverInfo?.name;

      if (!response.ok && [400, 404, 405].includes(response.status)) {
        response = await fetch(this.endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 'test',
            method: 'initialize',
            params: {
              protocolVersion: '2025-11-25',
              capabilities: {},
              clientInfo: { name: 'JNbot test', version: app.getVersion() },
            },
          }),
          signal: AbortSignal.timeout(5_000),
        });
        body = await this.mcpResponseBody(response) as {
          result?: { serverInfo?: { name?: string }; protocolVersion?: string };
        } | null;
        protocolVersion = body?.result?.protocolVersion;
        serverName = body?.result?.serverInfo?.name;
      }

      const ok = response.ok && Boolean(protocolVersion) && Boolean(serverName);
      if (ok) {
        this.touchClient(client.id);
        this.emitActivity();
      }
      return {
        ok,
        message: ok
          ? `MCP authentication succeeded (${protocolVersion}).`
          : `MCP returned ${response.status}${response.ok ? ' with an invalid discovery response.' : '.'}`,
        protocolVersion,
        relayConnected: this.relayConnected,
      };
    } catch (error) {
      return { ok: false, message: sanitizeError(error) };
    }
  }

  async removeClient(clientId: string): Promise<void> {
    this.pending.forEach((value, id) => {
      if (value.clientId === clientId) this.pending.delete(id);
    });
    this.operations.cancelClient(clientId);
    await this.botBridge.stopClientSessions(clientId);
    this.scriptHandler.deviceHandler.removeDevice(clientId);
    this.activeClientIds.delete(clientId);
    this.emitActivity();
  }

  // ===========================================================================
  // Approvals & Audit Trail
  // ===========================================================================

  async decideApproval(operationId: string, approved: boolean, profileKeys?: string[]): Promise<McpOperation> {
    const pairing = this.relayPairings.get(operationId);
    if (pairing) {
      this.relayPairings.delete(operationId);
      if (approved) {
        // Reconnecting the same assistant keeps its existing client and permissions.
        const existing = this.clients().find(({ name }) => name === pairing.clientName);
        const clientId = existing
          ? profileKeys?.length
            ? this.updateClient(existing.id, { profileKeys }).id
            : existing.id
          : this.createClient({
              name: pairing.clientName,
              provider: /chatgpt/i.test(pairing.clientName) ? 'chatgpt' : /claude/i.test(pairing.clientName) ? 'claude' : 'custom',
              profileKeys: profileKeys?.length ? profileKeys : [this.scriptHandler.settings.bootstrapProfileKey],
            }).client.id;
        this.relayClient.sendPairingDecision(pairing.pairingId, true, clientId, pairing.requestedScopes);
      } else {
        this.relayClient.sendPairingDecision(pairing.pairingId, false);
      }
      this.emitActivity();
      return {
        operationId,
        status: approved ? 'succeeded' : 'denied',
        tool: 'pair_mcp_client',
        clientId: '',
        acceptedAt: Date.now(),
        updatedAt: Date.now(),
        pollAfterMs: 0,
        deduplicated: false,
        summary: approved ? 'MCP client paired' : 'MCP pairing denied',
      };
    }

    const pending = this.pending.get(operationId);
    if (!pending) throw new Error('Operation is no longer awaiting approval.');

    this.pending.delete(operationId);
    const operation = approved
      ? this.operations.approve(operationId, pending.execute)
      : this.operations.deny(operationId);

    this.record(pending.clientId, operation, approved ? 'allowed' : 'denied');
    this.emitActivity();
    return operation;
  }

  clearAudit(): void {
    this.audit.length = 0;
    this.emitActivity();
  }

  pluginDocs(): string {
    return this.docs;
  }

  // ===========================================================================
  // HTTP Request Handling & MCP Server Dispatch
  // ===========================================================================

  private async handleHttp(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      if (request.url !== '/mcp') {
        return this.json(response, 404, { error: 'not_found' });
      }
      if (!['POST', 'GET', 'DELETE'].includes(request.method ?? '')) {
        return this.json(response, 405, { error: 'method_not_allowed' });
      }
      if (!this.validHost(request.headers.host) || !this.validOrigin(request.headers.origin)) {
        return this.json(response, 403, { error: 'invalid_request_origin' });
      }

      const token = request.headers.authorization?.replace(/^Bearer\s+/i, '');
      const client = token ? this.clientByToken(token) : undefined;
      if (!client) {
        return this.json(response, 401, { error: 'invalid_client' });
      }

      if (!consumeRateLimit(this.rateWindows, client.id, RATE_LIMIT, RATE_WINDOW_MS)) {
        return this.json(response, 429, { error: 'rate_limited' });
      }

      this.touchClient(client.id);
      const body = request.method === 'POST' ? await this.readBody(request) : undefined;
      this.activeClientIds.add(client.id);

      const handler = createMcpHandler(() => this.createServer(client), {
        legacy: 'stateless',
        bus: this.bus,
      });
      await toNodeHandler(handler)(request, response, body);
    } catch (error) {
      console.error('[MCP] Request failed:', error);
      if (!response.headersSent) {
        this.json(response, 500, { error: sanitizeError(error) });
      } else {
        response.end();
      }
    }
  }

  private createServer(client: McpClientContext): McpServer {
    const server = new McpServer(
      { name: 'JNbot MCP', version: app.getVersion() },
      { instructions: MCP_INSTRUCTIONS },
    );

    for (const tool of this.tools(client)) {
      server.registerTool(
        tool.name,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: tool.schema,
          annotations: {
            readOnlyHint: Boolean(tool.readOnly),
            destructiveHint: !tool.readOnly,
            openWorldHint: !tool.readOnly,
          },
        },
        async (raw) => {
          try {
            const result = await tool.handler(raw as Record<string, unknown>, client);
            const structuredContent = asStructuredContent(result);
            return {
              content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
              structuredContent,
            };
          } catch (error) {
            console.error(`[MCP] Tool ${tool.name} failed:`, error);
            // The SDK keeps only error.message; send input problems with their details so the model can fix them.
            if (!(error instanceof McpInputError) || !error.details) throw error;
            const structuredContent = asStructuredContent({ error: error.message, ...error.details });
            return {
              content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
              structuredContent,
              isError: true,
            };
          }
        },
      );
    }

    this.registerResources(server, client);
    this.registerPrompts(server, client);
    server.server.registerCapabilities({ resources: { subscribe: true } });
    return server;
  }

  /** Read-only documents clients can attach as context without a tool call. */
  private registerResources(server: McpServer, client: McpClientContext) {
    for (const section of JNBOT_REFERENCE_SECTION_IDS) {
      server.registerResource(
        `reference-${section}`,
        `jnbot://reference/${section}`,
        { title: `JNbot reference: ${section}`, mimeType: 'text/plain' },
        async (uri) => ({ contents: [{ uri: uri.href, text: this.getReference(section).content }] }),
      );
    }
    if (client.permissions.mcp.observe === 'allow') this.registerLiveResources(server, client);
    if (client.permissions.mcp.plugins === 'deny') return;
    server.registerResource(
      'plugin-source',
      new ResourceTemplate('jnbot://plugins/{pluginId}', {
        list: async () => ({
          resources: this.macros.toList().map((plugin) => ({
            uri: `jnbot://plugins/${plugin.pluginId}`,
            name: plugin.name,
            mimeType: 'text/plain',
          })),
        }),
      }),
      { title: 'Plugin source', mimeType: 'text/plain' },
      async (uri, variables) => ({
        contents: [{ uri: uri.href, text: this.currentSource(String(variables.pluginId)) ?? '' }],
      }),
    );
  }

  /**
   * Live profile and bot data. Clients that listen get `resources/updated`
   * when it changes (see publishResourceUpdates).
   */
  private registerLiveResources(server: McpServer, client: McpClientContext) {
    const json = (uri: URL, value: unknown) => ({
      contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(value) }],
    });
    const profileResource = (name: string, title: string, read: (profileKey: string) => unknown | Promise<unknown>) =>
      server.registerResource(
        `profile-${name}`,
        new ResourceTemplate(`jnbot://profiles/{profileKey}/${name}`, {
          list: async () => ({
            resources: this.allowedProfiles(client).map((profileKey) => ({
              uri: `jnbot://profiles/${encodeURIComponent(profileKey)}/${name}`,
              name: `${title}: ${profileKey}`,
              mimeType: 'application/json',
            })),
          }),
        }),
        { title, mimeType: 'application/json' },
        async (uri, variables) => {
          const profileKey = decodeURIComponent(String(variables.profileKey));
          this.assertProfile(client, profileKey);
          return json(uri, await read(profileKey));
        },
      );
    profileResource('status', 'Bots and running plugins', (profileKey) => this.botBridge.context([profileKey])[0]);
    profileResource('logs', 'Recent logs', (profileKey) =>
      serializeMcpRunLogs(this.runtimeFor(client, profileKey).consoleHandler.getAllLogs(), 100));
    profileResource('notes', 'Notes', (profileKey) => this.notes.list(profileKey));
    server.registerResource(
      'bot',
      new ResourceTemplate('jnbot://bots/{profileKey}/{account}', {
        list: async () => ({
          resources: this.allowedProfiles(client).flatMap((profileKey) =>
            this.botBridge.activeAccounts(profileKey).map((account) => ({
              uri: this.botUri(profileKey, account),
              name: `${account} (${profileKey})`,
              mimeType: 'application/json',
            }))),
        }),
      }),
      { title: 'Bot state, chat and events', mimeType: 'application/json' },
      async (uri, variables) => json(uri, await this.readState(client, {
        profileKey: decodeURIComponent(String(variables.profileKey)),
        account: decodeURIComponent(String(variables.account)),
      }, ['chat', 'events'])),
    );
  }

  private botUri(profileKey: string, account: string) {
    return `jnbot://bots/${encodeURIComponent(profileKey)}/${encodeURIComponent(account)}`;
  }

  /** Tells listening clients which live resources changed. Cheap: main-process data only. */
  private publishResourceUpdates() {
    if (!this.bus.listenerCount) {
      this.fingerprints.clear();
      return;
    }
    const seen = new Set<string>();
    const update = (uri: string, fingerprint: string) => {
      seen.add(uri);
      const previous = this.fingerprints.get(uri);
      this.fingerprints.set(uri, fingerprint);
      if (previous !== undefined && previous !== fingerprint) this.bus.publish({ kind: 'resource_updated', uri });
    };
    for (const profile of this.botBridge.listProfiles()) {
      const key = encodeURIComponent(profile.profileKey);
      const bots = this.botBridge.listBots(profile.profileId);
      const runs = this.botBridge.listActiveRuns(profile.profileId);
      update(`jnbot://profiles/${key}/status`, JSON.stringify([
        bots.map((bot) => [bot.username, bot.status]),
        runs.map((run) => [run.instanceId, run.name]),
      ]));
      const lastLog = this.scriptHandler.getRuntime(profile.profileId).consoleHandler.getConsole().at(-1);
      update(`jnbot://profiles/${key}/logs`, String(lastLog?.[4] ?? 0));
      for (const bot of bots) update(this.botUri(profile.profileKey, bot.username), String(bot.status));
    }
    for (const uri of this.fingerprints.keys()) if (!seen.has(uri) && uri.startsWith('jnbot://bots/')) {
      this.fingerprints.delete(uri);
      this.bus.publish({ kind: 'resource_updated', uri });
    }
  }

  /** Ready-made workflows that show up as slash commands in MCP clients. */
  private registerPrompts(server: McpServer, client: McpClientContext) {
    const prompt = (name: string, title: string, description: string, text: (args: Record<string, string>) => string) =>
      server.registerPrompt(
        name,
        { title, description, argsSchema: z.object({ request: z.string().describe('What you want, in your own words.') }) },
        (args) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text: text(args) } }] }),
      );
    if (client.permissions.mcp.plugins === 'deny') return;
    prompt('write-plugin', 'Write a plugin', 'Create a JNbot plugin or action from a description.', ({ request }) =>
      `Create a JNbot plugin: ${request}\n\nFirst call get_plugin mode "authoring", read any reference section you need, add options for adjustable behaviour, then save it with save_plugin.`);
    prompt('plugin-from-recording', 'Plugin from a recording', 'Turn something you recorded into a plugin that also works when things are somewhere else.', ({ request }) =>
      `Make a JNbot plugin from my recording: ${request}\n\nFind the recording in list_plugins (language "recording"; if I did not say which, take the most recently edited one) and read it with read_recording. Work out the goal behind what I did, not the exact moves, then write the plugin as described under "Plugins from recordings".`);
    prompt('create-trigger', 'Create a trigger', 'Create a trigger that reacts to a bot event.', ({ request }) =>
      `Create a JNbot trigger: ${request}\n\nCall get_jnbot_context and get_plugin mode "automations" first, then save it with save_automation.`);
    prompt('build-chain', 'Build a chain', 'Build a chain of actions that runs on every selected alt.', ({ request }) =>
      `Build a JNbot chain: ${request}\n\nCall get_jnbot_context, get_plugin mode "actions" for the available actions and mode "automations" for alt tags. Use setup code only when the steps alone cannot do it. Then save it with save_automation.`);
    prompt('schedule', 'Schedule a plugin', 'Run a plugin or chain at a set time, or whenever its cooldown is ready.', ({ request }) =>
      `Set this up in JNbot: ${request}\n\nCall get_jnbot_context, list_plugins and get_plugin mode "automations". Use a schedule for fixed times, or turn on auto-run on an existing cooldown for "as soon as it's ready", then save it with save_automation.`);
    prompt('debug-run', 'Fix a stuck plugin', 'Find out why a plugin or bot is stuck, shows errors or is not working, and fix it.', ({ request }) =>
      `Help me with this in JNbot: ${request}\n\nDo not ask me for code or logs: call get_jnbot_context (see recentProblems and activeRuns), then diagnose_run, and read the plugin source with get_plugin mode "source" if the code is wrong. Explain the cause simply, fix it with the smallest change (help the bot, change a setting, restart, or edit the code only if the plugin is editable), and check again that it works.`);
  }

  tools(client: McpClientContext): McpToolDefinition[] {
    return createMcpTools(this, client);
  }

  // ===========================================================================
  // Tool Execution Helpers
  // ===========================================================================

  submit(
    client: McpClientContext,
    tool: string,
    pack: McpPack,
    target: McpBotTarget | undefined,
    args: Record<string, unknown>,
    execute: () => Promise<unknown>,
    options: { summary?: string; requireApproval?: boolean } = {},
  ) {
    const profileKey = target?.profileKey ?? (typeof args.profileKey === 'string' ? args.profileKey : undefined);
    // Profile edits work on closed profiles too; bot tools check for a running profile themselves.
    if (profileKey) this.assertProfile(client, profileKey);

    const policy = client.permissions.mcp[pack] as McpPermission;
    if (policy === 'deny') {
      throw new Error('This client is not permitted to use this operation.');
    }

    const safeExecute = async () => this.publicValue(await execute());
    const operation = this.operations.create({
      clientId: client.id,
      tool,
      target,
      args,
      requestKey: typeof args.requestKey === 'string' ? args.requestKey : undefined,
      summary: options.summary ?? this.summary(tool, target),
      requiresApproval: policy === 'ask' || !!options.requireApproval,
      execute: safeExecute,
    });

    if (operation.status === 'awaiting_approval') {
      this.pending.set(operation.operationId, {
        clientId: client.id,
        execute: safeExecute,
        args,
      });
    }

    this.record(client.id, operation, operation.status === 'awaiting_approval' ? 'approval_required' : 'allowed');
    this.emitActivity();
    return operation;
  }

  actionOperation(
    client: McpClientContext,
    tool: string,
    args: Record<string, unknown>,
    actionId: string,
    input?: Record<string, unknown>,
  ) {
    const targets = this.targets(args);
    return this.submit(
      client,
      tool,
      'control',
      this.operationTarget(targets),
      args,
      () => this.forEachTarget(targets, (target) => this.botBridge.action(target, actionId, input ?? {})),
    );
  }

  /** `account`, or every entry of `accounts` (`["*"]` = all active bots). */
  targets(args: Record<string, unknown>): McpBotTarget[] {
    const profileKey = String(args.profileKey);
    const accounts = Array.isArray(args.accounts)
      ? (args.accounts as string[]).includes('*')
        ? this.botBridge.activeAccounts(profileKey)
        : (args.accounts as string[])
      : [String(args.account)];
    if (!accounts.length) throw new Error('No active bots match accounts.');
    return accounts.map((account) => ({ profileKey, account }));
  }

  private operationTarget(targets: McpBotTarget[]): McpBotTarget {
    return targets.length === 1
      ? targets[0]
      : { profileKey: targets[0].profileKey, account: `${targets.length} bots` };
  }

  /** Run on one target as-is, or on several with a per-account result. */
  private async forEachTarget(targets: McpBotTarget[], run: (target: McpBotTarget) => Promise<unknown>) {
    if (targets.length === 1) return run(targets[0]);
    const settled = await Promise.allSettled(targets.map(run));
    return {
      results: settled.map((result, index) => ({
        account: targets[index].account,
        ok: result.status === 'fulfilled',
        ...(result.status === 'fulfilled' ? { result: result.value } : { error: sanitizeError(result.reason) }),
      })),
    };
  }

  moveAction(value: string): string {
    return MOVE_ACTION_MAP[value];
  }

  interactionAction(value: string): string {
    return INTERACTION_ACTION_MAP[value];
  }

  inventoryAction(value: string): string {
    return INVENTORY_ACTION_MAP[value];
  }

  target(args: Record<string, unknown>): McpBotTarget {
    return {
      profileKey: String(args.profileKey),
      account: String(args.account),
    };
  }

  joinInput(args: Record<string, unknown>) {
    return {
      version: args.version ? String(args.version) : undefined,
      login: args.login === undefined ? true : Boolean(args.login),
      gamemode: args.gamemode ? String(args.gamemode) : undefined,
    };
  }

  async readState(client: McpClientContext, target: McpBotTarget, include: string[] = [], since?: string) {
    this.assertProfile(client, target.profileKey);
    const optional = (key: string, read: () => Promise<unknown>) =>
      include.includes(key) ? read() : Promise.resolve(undefined);
    const [state, chat, inventory, players, events] = await this.withReadTimeout(
      Promise.all([
        this.botBridge.state(target),
        optional('chat', () => this.botBridge.chat(target, { limit: 100, cursor: since })),
        optional('inventory', () => this.botBridge.inventory(target)),
        optional('players', () => this.botBridge.players(target)),
        optional('events', () => this.botBridge.events(target, { cursor: since })),
      ]),
    );

    return this.publicValue({
      state,
      ...(chat === undefined ? {} : { chat }),
      ...(inventory === undefined ? {} : { inventory }),
      ...(players === undefined ? {} : { players }),
      ...(events === undefined ? {} : { events }),
    });
  }

  async inspectWorld(client: McpClientContext, args: Record<string, unknown>) {
    const target = this.target(args);
    this.assertProfile(client, target.profileKey);

    const mode = String(args.mode);
    const input = { ...args };
    delete input.profileKey;
    delete input.account;
    delete input.mode;

    const request = mode === 'nearby_entities'
      ? this.botBridge.entities(target, input)
      : mode === 'block_at'
        ? this.botBridge.block(target, input)
        : this.botBridge.find(target, input);

    return this.publicValue(await this.withReadTimeout(request));
  }

  private async withReadTimeout<T>(value: Promise<T>): Promise<T> {
    return Promise.race([
      value,
      new Promise<T>((_, reject) =>
        setTimeout(() => reject(new Error('read_timeout: bot did not respond within five seconds.')), READ_TIMEOUT_MS),
      ),
    ]);
  }

  getPlugin(client: McpClientContext, args: Record<string, unknown>) {
    const mode = String(args.mode);
    if (mode === 'source') {
      const result = this.macros.getMacro(String(args.pluginId));
      // a recording is thousands of motion frames: never hand it over whole
      if (result.status === 'success' && result.info?.language === 'recording')
        return { ...result, code: undefined, recording: 'This plugin is a recording of the player. Read it with read_recording.' };
      return result;
    }
    if (mode === 'actions') {
      const runtime = this.runtimeFor(client, String(args.profileKey));
      return this.scriptHandler.getUiActions(runtime.profileId);
    }
    if (mode === 'automations') {
      return this.plugins.getAutomations(this.runtimeFor(client, String(args.profileKey)).profileId);
    }
    if (mode === 'options') {
      const runtime = this.runtimeFor(client, String(args.profileKey));
      return this.plugins.getOptions(runtime.profileId, String(args.pluginId), args.preset as string | undefined);
    }
    return {
      entryPoint: args.scriptType === 'action' ? 'async function main(bot, settings, args?)' : 'Plugin scripts run with script.settings.',
      guide: PLUGIN_AUTHORING_GUIDE,
      referenceSections: JNBOT_REFERENCE_SECTION_IDS,
    };
  }

  readRecording(args: Record<string, unknown>) {
    return this.recordings.read(args as unknown as ReadRecordingArgs);
  }

  async savePlugin(client: McpClientContext, args: Record<string, unknown>) {
    const resolved = this.resolvePluginUpdate(args);
    const optionSchema = resolved.optionSchema === undefined
      ? undefined
      : validatePluginOptionSchema(resolved.optionSchema);
    const normalizedArgs = optionSchema === undefined ? resolved : { ...resolved, optionSchema };
    const mode = String(normalizedArgs.mode);
    const target = typeof normalizedArgs.profileKey === 'string' ? { profileKey: normalizedArgs.profileKey, account: 'plugin' } : undefined;

    if (mode === 'source') {
      if (!normalizedArgs.name || !normalizedArgs.source) {
        throw new Error('Plugin name and source are required.');
      }
      const validation = await this.pluginInstaller.validate(
        {
          source: String(normalizedArgs.source),
          language: (normalizedArgs.language as 'js' | 'ts') ?? 'js',
          scriptType: (normalizedArgs.scriptType as 'script' | 'action') ?? 'script',
          optionSchema: normalizedArgs.optionSchema as any,
        },
        false,
      );
      if (!validation.valid) {
        throw new McpInputError('Plugin source does not satisfy the JNbot authoring contract.', {
          field: 'source',
          issues: validation.errors.map((problem) => ({ path: 'source', problem })),
          correction: 'Fix each reported source issue, then retry the same save_plugin call.',
        });
      }
      if (normalizedArgs.dryRun) {
        const { changedLines, optionSchema: schema } = this.pluginPreview(normalizedArgs);
        return { valid: true, saved: false, changedLines, optionSchemaChanged: schema?.changed };
      }
    }

    const pluginId = normalizedArgs.pluginId ? String(normalizedArgs.pluginId) : undefined;
    const pluginName = pluginId ? this.pluginName(pluginId) : String(normalizedArgs.name);
    const summary = mode === 'options'
      ? `Changed the settings of ${pluginName}${normalizedArgs.preset ? ` (preset ${normalizedArgs.preset})` : ''}`
      : mode === 'schema'
        ? `Changed which settings ${pluginName} has`
        : `${pluginId ? 'Updated' : 'Created'} plugin ${pluginName}`;
    return this.submit(client, 'save_plugin', 'plugins', target, normalizedArgs, () => this.changes.track({
      clientName: client.name,
      summary,
      profileKey: target?.profileKey,
      plugin: mode === 'options' ? undefined : { pluginId },
    }, async () => {
      if (mode === 'options') {
        const runtime = this.runtimeFor(client, String(normalizedArgs.profileKey));
        return this.plugins.updateOptions(
          runtime.profileId,
          String(normalizedArgs.pluginId),
          (normalizedArgs.values as Record<string, unknown>) ?? {},
          Boolean(normalizedArgs.replace),
          normalizedArgs.preset as string | undefined,
        );
      }
      if (mode === 'schema') {
        return this.plugins.updateSchema(String(normalizedArgs.pluginId), (normalizedArgs.optionSchema as any) ?? []);
      }
      return this.pluginInstaller.install(
        {
          clientId: client.id,
          name: String(normalizedArgs.name),
          description: normalizedArgs.description ? String(normalizedArgs.description) : undefined,
          language: (normalizedArgs.language as 'js' | 'ts') ?? 'js',
          scriptType: (normalizedArgs.scriptType as 'script' | 'action') ?? 'script',
          source: String(normalizedArgs.source),
          optionSchema: normalizedArgs.optionSchema as any,
          targetPluginId: normalizedArgs.pluginId ? String(normalizedArgs.pluginId) : undefined,
        },
        false,
      );
    }));
  }

  /**
   * An update by pluginId keeps the plugin's name, type, language and option
   * schema unless given, and `edits` (find → replace) apply to its current source.
   */
  private resolvePluginUpdate(args: Record<string, unknown>) {
    if (args.mode !== 'source' || !args.pluginId) return args;
    const pluginId = String(args.pluginId);
    const info = this.macros.readPluginInfo(pluginId);
    if (!info) throw new McpInputError('Plugin not found.', { field: 'pluginId', correction: 'Use a pluginId from list_plugins. Profile scripts and built-in plugins cannot be edited.' });
    if (info.language !== 'js' && info.language !== 'ts')
      throw new McpInputError('This plugin is not written in code, so it cannot be edited here.', { field: 'pluginId' });
    let source = args.source as string | undefined;
    if (args.edits) {
      source = this.currentSource(pluginId) ?? '';
      const edits = args.edits as { find: string; replace: string }[];
      const issues = edits.flatMap(({ find }, index) => {
        const count = source!.split(find).length - 1;
        return count === 1 ? [] : [{ path: `edits.${index}.find`, problem: count ? `matches ${count} places; add more surrounding code` : 'not found in the current source' }];
      });
      if (issues.length)
        throw new McpInputError('Some edits do not match the current source exactly once.', {
          field: 'edits',
          issues,
          correction: 'Read the current source with get_plugin mode "source", fix those find texts and retry.',
        });
      for (const { find, replace } of edits) source = source!.replace(find, () => replace);
    }
    return {
      ...args,
      source,
      name: args.name ?? info.name,
      description: args.description ?? info.description,
      scriptType: args.scriptType ?? info.scriptType ?? 'script',
      language: args.language ?? info.language,
      optionSchema: args.optionSchema ?? info.config ?? [],
    };
  }

  private pluginName(pluginId: string) {
    return this.macros.readPluginInfo(pluginId)?.name ?? pluginId;
  }

  runPlugin(client: McpClientContext, args: Record<string, unknown>) {
    const runtime = this.runtimeFor(client, String(args.profileKey));
    const pluginId = String(args.pluginId);
    const targets = args.account || args.accounts ? this.targets(args) : undefined;
    const overrides = { ...(args.optionOverrides as Record<string, unknown>) };
    if (args.preset) {
      const stored = this.scriptHandler.settings.getProfileSettings(runtime.profileKey).scripts?.[pluginId];
      const presetId = findPresetId(stored, String(args.preset));
      if (!presetId) throw new McpInputError(`Unknown preset: ${args.preset}`, { field: 'preset' });
      overrides[PRESET_OPTION] = presetId;
    }

    return this.submit(client, 'run_plugin', 'plugins', targets && this.operationTarget(targets), args, async () => {
      if (args.mode === 'run') {
        const started = await this.scriptHandler.runByPluginId(runtime.profileId, pluginId, overrides);
        const runId = runtime.activeScripts.getScriptsByScriptId(pluginId).at(-1)?.instanceId;
        return { started, ...(runId ? { runId } : {}) };
      }
      if (!targets) {
        throw new Error('An account is required for an action plugin.');
      }
      return this.forEachTarget(targets, (target) => this.botBridge.runPluginAction(
        this.botBridge.target(target),
        pluginId,
        (args.args as unknown[]) ?? [],
        overrides,
      ));
    });
  }

  saveAutomation(client: McpClientContext, args: Record<string, unknown>) {
    const runtime = this.runtimeFor(client, String(args.profileKey));
    const kind = args.kind as 'trigger' | 'chain' | 'cooldown' | 'schedule';
    const remove = Boolean(args.deleteId);
    const input = remove ? { id: args.deleteId } : (args[kind] as Record<string, unknown>);
    const target = { profileKey: runtime.profileKey, account: `${kind}s` };
    const label = (input?.name as string | undefined) ?? (input?.id as string | undefined);
    const summary = `${remove ? 'Deleted' : input?.id ? 'Updated' : 'Created'} ${kind}${label ? ` ${label}` : ''}`;
    return this.submit(client, 'save_automation', 'plugins', target, args, () =>
      this.changes.track({ clientName: client.name, summary, profileKey: runtime.profileKey }, async () => {
        if (kind === 'trigger') return this.plugins.saveTrigger(runtime.profileKey, input, remove);
        if (kind === 'cooldown') return this.plugins.saveCooldown(runtime.profileKey, input, remove);
        if (kind === 'schedule') return this.plugins.saveSchedule(runtime.profileId, input, remove);
        return this.plugins.saveChain(runtime.profileId, input, remove);
      }));
  }

  getNotes(client: McpClientContext, args: Record<string, unknown>) {
    this.assertProfile(client, String(args.profileKey));
    return { notes: this.notes.list(String(args.profileKey), args.query as string | undefined) };
  }

  saveNote(client: McpClientContext, args: Record<string, unknown>) {
    const profileKey = String(args.profileKey);
    this.assertProfile(client, profileKey);
    const result = this.notes.save(profileKey, String(args.key).trim(), String(args.text ?? ''));
    this.bus.publish({ kind: 'resource_updated', uri: `jnbot://profiles/${encodeURIComponent(profileKey)}/notes` });
    return result;
  }

  /** Notes for get_jnbot_context, shortened so the context stays small. */
  contextNotes(profileKey: string) {
    const notes = this.notes.list(profileKey);
    return notes.length
      ? {
          notes: notes.map(({ key, text }) => ({ key, text: text.length > 300 ? `${text.slice(0, 300)}…` : text })),
          ...(notes.some(({ text }) => text.length > 300) ? { notesTruncated: 'Call get_notes for the full text.' } : {}),
        }
      : {};
  }

  listChanges(client: McpClientContext, args: Record<string, unknown>) {
    return { changes: this.changes.list(this.allowedProfiles(client), Number(args.limit) || 20) };
  }

  getProfile(client: McpClientContext, args: Record<string, unknown>) {
    const profileKey = args.profileKey as string | undefined;
    if (!profileKey) return { profiles: this.profiles.list(this.allowedProfiles(client)) };
    this.assertProfile(client, profileKey);
    return this.profiles.view(profileKey);
  }

  saveProfile(client: McpClientContext, args: Record<string, unknown>) {
    const input = args as ProfileInput;
    if (input.profileKey) this.assertProfile(client, input.profileKey);
    if (input.copyFrom) this.assertProfile(client, input.copyFrom);
    const creating = !input.profileKey;
    const device = creating && client.permissions.profiles !== '*' ? this.deviceById(client.id) : undefined;
    if (creating && client.permissions.profiles !== '*' && !device)
      throw new Error('permission_denied: this assistant can only use its own profile.');
    if (input.dryRun) return this.profiles.save(input);
    const summary = `${creating ? (input.copyFrom ? 'Copied' : 'Created') : 'Edited'} profile ${input.name ?? input.profileKey ?? ''}`.trim();
    const target = input.profileKey ? { profileKey: input.profileKey, account: 'profile' } : undefined;
    return this.submit(client, 'save_profile', 'profiles', target, args, () =>
      this.changes.track({ clientName: client.name, summary, profileKey: input.profileKey, snapshot: 'profile' }, async () => {
        const result = this.profiles.save(input);
        // A client limited to some profiles gets the one it created. Read the grant again:
        // it may have changed while the change waited for approval.
        const current = device && this.deviceById(device.id);
        const granted = current?.permissions.profiles;
        if (current && Array.isArray(granted) && result.profileKey && !granted.includes(result.profileKey))
          this.scriptHandler.deviceHandler.updateDevice(current.id, {
            permissions: { ...current.permissions, profiles: [...granted, result.profileKey] },
          });
        return result;
      }));
  }

  saveAppSettings(client: McpClientContext, args: Record<string, unknown>) {
    const profileKey = String(args.profileKey);
    this.assertProfile(client, profileKey);
    const values = (args.values ?? {}) as Record<string, unknown>;
    const reset = (args.reset ?? []) as string[];
    const summary = `Changed ${[...Object.keys(values), ...reset].join(', ')} in ${profileKey}`;
    return this.submit(client, 'save_app_settings', 'profiles', { profileKey, account: 'settings' }, args, () =>
      this.changes.track({ clientName: client.name, summary, profileKey, snapshot: 'appSettings' }, async () =>
        this.profiles.saveAppSettings(profileKey, values, reset)));
  }

  detectServer(client: McpClientContext, args: Record<string, unknown>) {
    return this.submit(client, 'detect_server', 'profiles', undefined, args, async () => {
      const detection = await detectServer(args as DetectServerInput, this.scriptHandler.settings.JNdata.versions);
      const { joinBehaviours, ...profile } = applyServerDetection({} as ServerDetectionDraft, detection);
      // Ready for save_profile, with join methods the way it takes them.
      return { ...detection, saveProfile: { ...profile, onlineMode: detection.onlineMode, joinBehaviours } };
    });
  }

  getMarketplace(client: McpClientContext, args: Record<string, unknown>) {
    const profileKey = args.profileKey as string | undefined;
    if (profileKey) this.assertProfile(client, profileKey);
    if (typeof args.id === 'string') return this.marketplace.view(args.id, profileKey, args.pluginId as string | undefined);
    return this.marketplace.search(args as MarketSearchArgs);
  }

  async installMarketplaceItem(client: McpClientContext, args: Record<string, unknown>) {
    const profileKey = args.profileKey as string | undefined;
    if (profileKey) this.assertProfile(client, profileKey);
    const prepared = await this.marketplace.prepare(String(args.id), profileKey);
    // A new profile is outside a limited grant, like creating one with save_profile.
    if (prepared.kind === 'profile' && client.permissions.profiles !== '*')
      throw new Error('permission_denied: this assistant cannot install profiles.');
    const pack = prepared.kind === 'profile' ? 'profiles' : 'plugins';
    const target = prepared.input.profileKey ? { profileKey: prepared.input.profileKey, account: 'automations' } : undefined;
    // The approval shows what gets installed; anything the user should check first always asks.
    return this.submit(
      client,
      'install_marketplace_item',
      pack,
      target,
      { ...args, kind: prepared.kind, title: prepared.title },
      prepared.install,
      { summary: `Install ${prepared.kind} ${prepared.title} from the marketplace`, requireApproval: prepared.needsReview },
    );
  }

  getAlts(client: McpClientContext, args: Record<string, unknown>) {
    const profileKey = String(args.profileKey);
    this.assertProfile(client, profileKey);
    return this.profiles.alts(profileKey, args.query as string | undefined, Number(args.limit) || 100);
  }

  saveAlts(client: McpClientContext, args: Record<string, unknown>) {
    const profileKey = String(args.profileKey);
    this.assertProfile(client, profileKey);
    const input = args as AltsInput;
    const parts = [
      input.upsert?.length && `saved ${input.upsert.length} alt${input.upsert.length === 1 ? '' : 's'}`,
      input.remove?.length && `removed ${input.remove.length} alt${input.remove.length === 1 ? '' : 's'}`,
      input.tags?.length && `changed tag${input.tags.length === 1 ? '' : 's'} ${input.tags.map(({ name }) => name).join(', ')}`,
    ].filter(Boolean);
    const summary = `${parts.join(', ')} in ${profileKey}`.replace(/^./, (c) => c.toUpperCase());
    return this.submit(client, 'save_alts', 'profiles', { profileKey, account: 'alts' }, args, () =>
      this.changes.track({ clientName: client.name, summary, profileKey, snapshot: 'alts' }, async () =>
        this.profiles.saveAlts(profileKey, input)));
  }

  revertChange(client: McpClientContext, args: Record<string, unknown>) {
    const changeId = String(args.changeId);
    const profileKey = this.changes.profileOf(changeId);
    const target = profileKey ? { profileKey, account: 'changes' } : undefined;
    const pack = this.changes.isProfileChange(changeId) ? 'profiles' : 'plugins';
    return this.submit(client, 'revert_change', pack, target, args, async () =>
      this.changes.revert(changeId, Boolean(args.force)));
  }

  diagnose(client: McpClientContext, args: Record<string, unknown>) {
    const runtime = this.runtimeFor(client, String(args.profileKey));
    return diagnoseRun(this.scriptHandler, this.botBridge, this.plugins, runtime, {
      runId: args.runId as number | undefined,
      pluginId: args.pluginId as string | undefined,
      account: args.account as string | undefined,
    }).then((result) => this.publicValue(result));
  }

  private pluginPreview(args: Record<string, unknown>) {
    return this.pluginInstaller.preview({
      source: String(args.source),
      optionSchema: args.optionSchema as any,
      targetPluginId: args.pluginId ? String(args.pluginId) : undefined,
    });
  }

  /** Check AI-written plugin source against the authoring contract. */
  async validatePlugin(draft: { source: string; scriptType?: 'script' | 'action'; optionSchema?: unknown }) {
    try {
      const optionSchema = validatePluginOptionSchema(draft.optionSchema ?? []);
      return await this.pluginInstaller.validate({ source: draft.source, scriptType: draft.scriptType, optionSchema }, false);
    } catch (error) {
      return { valid: false, errors: [sanitizeError(error)] };
    }
  }

  pluginSource(pluginId: string): string | undefined {
    return this.currentSource(pluginId);
  }

  private currentSource(pluginId: string): string | undefined {
    const code = (this.macros.readPlugin(pluginId) as { code?: unknown } | null)?.code;
    return typeof code === 'string' ? code : undefined;
  }

  getRun(client: McpClientContext, args: Record<string, unknown>) {
    const runtime = this.runtimeFor(client, String(args.profileKey));
    const run = runtime.activeScripts.toObject()[Number(args.runId)] ?? null;
    if (!args.logs) return run;
    const logs = runtime.consoleHandler.getAllLogs();
    return {
      run,
      logs: serializeMcpRunLogs(run ? logs.filter(([, , , scriptId]) => scriptId === run.scriptId) : logs, Number(args.limit) || 200),
    };
  }

  stopRun(client: McpClientContext, args: Record<string, unknown>) {
    const runtime = this.runtimeFor(client, String(args.profileKey));
    return this.submit(
      client,
      'stop_run',
      'plugins',
      { profileKey: String(args.profileKey), account: `run:${args.runId}` },
      args,
      async () => {
        await runtime.activeScripts.getScript(Number(args.runId))?.stop();
        return { stopped: true };
      },
    );
  }

  /** Show a build in the Builder page; kept until the page picks it up (it may not be open yet). */
  openBuild(spec: BuildSpec) {
    this.pendingBuild = spec;
    this.scriptHandler.windowHandler.sendToAll('BUILDER_SPEC', spec);
  }

  takePendingBuild() {
    const spec = this.pendingBuild;
    this.pendingBuild = undefined;
    return spec;
  }

    getReference(section: string) {
    if (section === 'authoring') return { section, content: PLUGIN_AUTHORING_GUIDE };
    if (section === 'examples') return { section, content: PLUGIN_FULL_EXAMPLES };

    if (!Object.prototype.hasOwnProperty.call(JNBOT_REFERENCE_SECTION_MARKERS, section)) {
      throw new Error(`Unknown JNbot reference section: ${section}`);
    }

    const referenceSection = section as JnbotReferenceSection;
    const marker = JNBOT_REFERENCE_SECTION_MARKERS[referenceSection as keyof typeof JNBOT_REFERENCE_SECTION_MARKERS];
    const start = PLUGIN_API_TYPES.indexOf(marker);
    if (start < 0) throw new Error(`Reference section is unavailable: ${section}`);

    const nextMarker = '\n// ─── ';
    const end = PLUGIN_API_TYPES.indexOf(nextMarker, start + marker.length);
    return {
      section: referenceSection,
      content: PLUGIN_API_TYPES.slice(start, end < 0 ? undefined : end).trim(),
    };
  }

  // ===========================================================================
  // Profile, Client & Device Helpers
  // ===========================================================================

  /** Every installed profile the client may use, whether or not the app has it open. */
  allowedProfiles(client: McpClientContext): string[] {
    const all = this.scriptHandler.settings.JNdata.serverList ?? [];
    const granted = client.permissions.profiles;
    return granted === '*' ? all : all.filter((key) => granted.includes(key));
  }

  assertProfile(client: McpClientContext, profileKey?: string): void {
    if (!profileKey || !this.allowedProfiles(client).includes(profileKey)) {
      throw new Error('permission_denied: profile is not available to this client.');
    }
  }

  /** The profile's runtime, opened like the app opens it when it is not open yet. */
  runtimeFor(client: McpClientContext, profileKey: string) {
    this.assertProfile(client, profileKey);
    const open = this.scriptHandler.getRuntimeByKey(profileKey);
    if (open) return open;
    const runtime = this.scriptHandler.enableProfile(profileKey);
    void this.scriptHandler.updateActiveIps(runtime.profileId).catch((error) =>
      console.warn('[MCP] Failed to refresh active IPs', error));
    return runtime;
  }

  private clients(): McpClientContext[] {
    return Object.values(this.scriptHandler.deviceHandler.getDevices())
      .map((device) => this.clientFromDevice(device))
      .filter((client) => client.permissions.mcp.enabled);
  }

  private clientById(id: string): McpClientContext | undefined {
    const device = this.deviceById(id);
    const client = device ? this.clientFromDevice(device) : undefined;
    return client?.permissions.mcp.enabled ? client : undefined;
  }

  /** Built-in callers (the in-app AI agent) that aren't paired devices. */
  private readonly internalClients = new Map<string, McpClientContext>();

  /**
   * A client for JNbot's own AI agent, limited to one profile. It can observe,
   * control bots and manage plugins without approvals, but never run raw code.
   */
  internalClient(id: string, name: string, profileKey: string): McpClientContext {
    const client: McpClientContext = {
      id,
      name,
      token: '',
      permissions: normalizePermissions({
        profiles: [profileKey],
        permissionMask: DEFAULT_REMOTE_PERMISSIONS,
        mcp: { enabled: true, observe: 'allow', control: 'allow', code: 'deny', plugins: 'allow', profiles: 'allow' },
      } as ClientPermissions),
    };
    this.internalClients.set(id, client);
    return client;
  }

  private clientName(id: string): string {
    return this.clientById(id)?.name ?? this.internalClients.get(id)?.name ?? 'Removed client';
  }

  private clientByToken(token: string): McpClientContext | undefined {
    const device = this.scriptHandler.deviceHandler.findDevice(token);
    const client = device ? this.clientFromDevice(device) : undefined;
    return client?.permissions.mcp.enabled ? client : undefined;
  }

  private deviceById(id: string): Device | undefined {
    return this.scriptHandler.deviceHandler.getDevice(id);
  }

  private clientFromDevice(device: Device): McpClientContext {
    return {
      id: device.id,
      name: device.name,
      token: device.token,
      permissions: normalizePermissions(device.permissions),
      createdAt: device.createdAt,
      lastActivityAt: device.lastActivityAt,
    };
  }

  private publicClient(client: McpClientContext): McpClientGrant {
    const permissions = client.permissions.mcp;
    const capabilities: McpCapability[] = [];

    if (permissions.observe === 'allow') {
      capabilities.push('bot_status', 'chat_players', 'world_entities');
    }
    if (permissions.control !== 'deny') {
      capabilities.push('bot_controls', 'inventory_windows', 'account_joining');
    }
    if (permissions.code !== 'deny') {
      capabilities.push('bot_scripting');
    }
    if (permissions.plugins !== 'deny') {
      capabilities.push('plugin_source_reading', 'plugin_draft_creation', 'plugin_execution');
    }

    return {
      id: client.id,
      name: client.name,
      provider: 'custom',
      capabilities,
      profileKeys: client.permissions.profiles === '*' ? ['*'] : client.permissions.profiles,
      accounts: [],
      approvalPolicy: {},
      createdAt: client.createdAt ?? 0,
      lastActivityAt: client.lastActivityAt,
      mcpPermissions: permissions,
    };
  }

  private touchClient(clientId: string): void {
    this.scriptHandler.deviceHandler.touchDevice(clientId);
  }

  private permissionsFromLegacy(update: Partial<McpClientGrant>, current: ClientPermissions) {
    if (update.mcpPermissions) return update.mcpPermissions;

    const next = { ...current.mcp };
    if (update.capabilities) {
      const capabilities = new Set(update.capabilities);
      next.observe = capabilities.has('bot_status') ? 'allow' : 'deny';
      next.control = capabilities.has('bot_controls') || capabilities.has('account_joining')
        ? (current.mcp.control === 'deny' ? 'ask' : current.mcp.control)
        : 'deny';
      next.code = capabilities.has('bot_scripting')
        ? (current.mcp.code === 'deny' ? 'ask' : current.mcp.code)
        : 'deny';
      next.plugins = capabilities.has('plugin_execution') || capabilities.has('plugin_draft_creation')
        ? (current.mcp.plugins === 'deny' ? 'ask' : current.mcp.plugins)
        : 'deny';
    }
    return next;
  }

  private approvals(): McpApprovalRequest[] {
    const operationApprovals: McpApprovalRequest[] = this.operations
      .list()
      .filter(({ status }) => status === 'awaiting_approval')
      .map((operation) => {
        const pending = this.pending.get(operation.operationId);
        const args = pending?.args ?? {};
        // Updates show a diff against the installed source; new plugins show the code.
        const pluginDiff = typeof args.source === 'string' && args.pluginId
          ? this.pluginPreview(args)
          : undefined;
        return {
          id: operation.operationId,
          clientId: operation.clientId,
          clientName: this.clientName(operation.clientId),
          tool: operation.tool,
          capability: 'bot_controls' as const,
          pluginDiff,
          arguments: {
            ...args,
            ...(typeof args.source === 'string' && !pluginDiff ? { code: args.source } : {}),
          },
          argumentHash: operation.operationId,
          target: operation.target ? { profileKey: operation.target.profileKey, account: operation.target.account } : undefined,
          summary: operation.summary,
          risk: operation.tool === 'run_bot_script' || operation.tool === 'save_plugin' ? 'high' as const : 'medium' as const,
          status: 'pending' as const,
          createdAt: operation.acceptedAt,
          expiresAt: operation.acceptedAt + 60 * 60_000,
        };
      });

    const clients = this.clients();
    const pairingApprovals: McpApprovalRequest[] = [...this.relayPairings.entries()].map(([id, pairing]) => {
      const existing = clients.find(({ name }) => name === pairing.clientName);
      return {
        id,
        clientId: existing?.id ?? '',
        clientName: pairing.clientName,
        tool: 'pair_mcp_client',
        capability: 'bot_status' as const,
        arguments: {
          requestedScopes: pairing.requestedScopes,
          ...(existing && { profileKeys: this.publicClient(existing).profileKeys }),
        },
        argumentHash: id,
        summary: `Allow ${pairing.clientName} to ${existing ? 'reconnect' : 'connect'} to JNbot`,
        risk: 'medium' as const,
        status: 'pending' as const,
        createdAt: Date.now(),
        expiresAt: pairing.expiresAt,
      };
    });

    return [...operationApprovals, ...pairingApprovals];
  }

  private record(clientId: string, operation: McpOperation, decision: McpAuditEvent['decision']) {
    this.touchClient(clientId);
    this.audit.push({
      id: operation.operationId,
      timestamp: Date.now(),
      clientId,
      clientName: this.clientName(clientId),
      tool: operation.tool,
      capability: 'bot_controls',
      target: operation.target ? { profileKey: operation.target.profileKey, account: operation.target.account } : undefined,
      decision,
      result: operation.status === 'failed' ? 'error' : operation.status === 'succeeded' ? 'success' : 'pending',
    });

    if (this.audit.length > 2_000) {
      this.audit.splice(0, this.audit.length - 2_000);
    }
  }

  private summary(tool: string, target?: McpBotTarget) {
    return target ? `${tool} for ${target.account} on ${target.profileKey}` : tool;
  }

  private publicValue(value: unknown): unknown {
    const redacted = redactMcpValue(value);
    if (Array.isArray(redacted)) {
      return redacted.map((item) => this.publicValue(item));
    }
    if (!redacted || typeof redacted !== 'object') {
      return redacted;
    }
    return Object.fromEntries(
      Object.entries(redacted as Record<string, unknown>)
        .filter(([key]) => !['botId', 'profileId', 'RUNTIME_SCRIPT_ID', 'INSTANCE_ID'].includes(key))
        .map(([key, item]) => [key, this.publicValue(item)]),
    );
  }

  private requestRelayPairingApproval(frame: PairingFrame): void {
    this.relayPairings.set(`pairing:${frame.pairingId}`, frame);
    this.emitActivity();
  }

  private async mcpResponseBody(response: Response): Promise<unknown> {
    const body = await response.text();
    const event = body.split('\n').find((line) => line.startsWith('data:'));
    const json = event ? event.slice(5).trim() : body;
    try {
      return json ? JSON.parse(json) : null;
    } catch {
      return null;
    }
  }

  private validHost(host?: string) {
    if (!host || !this.endpoint) return false;
    const port = new URL(this.endpoint).port;
    return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
  }

  private validOrigin(origin?: string) {
    return !origin || origin === 'https://chatgpt.com' || origin === 'https://claude.ai';
  }

  private async readBody(request: IncomingMessage) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += value.length;
      if (size > MAX_BODY_BYTES) throw new Error('Request body is too large.');
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }

  private json(response: ServerResponse, status: number, body: unknown) {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  }

  private runtimePath() {
    return path.join(this.storage.directory, 'runtime.json');
  }

  private writeRuntimeDiscovery() {
    if (this.endpoint) {
      fs.writeFileSync(
        this.runtimePath(),
        JSON.stringify({ endpoint: this.endpoint, pid: process.pid, startedAt: Date.now() }),
        { mode: 0o600 },
      );
    }
  }

  private removeRuntimeDiscovery() {
    try {
      fs.unlinkSync(this.runtimePath());
    } catch {}
  }

  private stdioConfiguration(token: string) {
    return {
      command: process.execPath,
      args: [path.join(app.getAppPath(), 'dist', 'main', 'mcp-stdio.js')],
      env: {
        // Runs the bridge with JNbot's bundled Node instead of opening another JNbot window.
        ELECTRON_RUN_AS_NODE: '1',
        JNBOT_MCP_RUNTIME: this.runtimePath(),
        JNBOT_MCP_TOKEN: token,
      },
    };
  }

  private emitActivity() {
    const snapshot = this.snapshot();
    this.scriptHandler.windowHandler.sendToAll('MCP_ACTIVITY', snapshot);
    // Phones (paired or running this backend) manage AI access too.
    backendMessaging.messenger.publish('MCP_ACTIVITY', { broadcast: 'clients' }, snapshot);
  }
}

export default McpManager;
