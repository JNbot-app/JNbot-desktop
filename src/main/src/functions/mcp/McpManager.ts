import { PROFILE_UI_TYPES } from '../../../../common/profileUiTypesSource';
import { enabledExtensions } from '../../../../common/uiExtension';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { app, nativeImage } from 'electron';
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
import { getServerStatus } from '../minecraft/pingServer';
import { saturatedColor } from '../../../../common/iconColor';
import { applyServerDetection, type ServerDetectionDraft } from '../../../../common/serverDetection';
import { diagnoseRun } from './McpDiagnostics';
import McpRecordings, { type ReadRecordingArgs } from './McpRecordings';
import McpMarketplace, { type MarketSearchArgs } from './McpMarketplace';
import { McpAppServices, type AppPage } from './McpAppServices';
import { McpMinecraftClient, type ClientControlAction } from './McpMinecraftClient';
import { McpMinecraftLauncher } from './McpMinecraftLauncher';
import { McpMinecraftServer } from './McpMinecraftServer';
import { buildStructure, type BuildToolArgs } from './McpBuilder';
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
import { builderGuide } from './McpBuilder';
import {
  BOT_ACTIONS,
  createMcpTools,
  type McpClientContext,
  type McpPack,
  type McpToolDefinition,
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
/** How long a write waits for its result before it returns as pending. */
const INLINE_WAIT_MS = 12_000;
const TERMINAL: McpOperation['status'][] = ['succeeded', 'failed', 'denied', 'cancelled'];
/**
 * Sent with every session, so it stays short: some clients cut instructions
 * off after about 2,000 characters. The details live in MCP_GUIDE, read on
 * demand with get_jnbot_reference section "guide".
 */
export const MCP_INSTRUCTIONS = `JNbot runs Minecraft bots ("alts") for the user. Start with get_jnbot_context. Before a larger task (writing a plugin, a plugin from a recording, fixing a stuck plugin, automations, profiles) read get_jnbot_reference section "guide" once.

Talk like a friend who plays Minecraft but does not code: short plain sentences, no code, JSON, ids or tool names unless asked. Use the names the app shows (profile name, alt, plugin and chain names). Look things up yourself instead of asking; when you must ask, ask one thing with 2-4 concrete choices, your suggestion first. Before deleting something, stopping a running plugin, disconnecting bots or changing many alts, say what will happen and wait for a yes.

Changes wait for their result. When one returns awaiting_approval, tell the user once to approve it in JNbot (AI Assistants → Approvals), then keep calling get_operation (it waits 15 s per call) until it is done; do not end your turn to wait. Never resubmit a pending change.

Work on your own and check your work: when something fails or a bot or plugin is stuck, call diagnose_run, look at the bot with get_bot_state (waitFor reacts to the game instead of polling) and inspect_world, fix the cause and check again. Never ask the user to paste code, logs or errors.

You can only use these tools and cannot change JNbot itself. Solve requests with what exists first (plugins, actions, chains, triggers, schedules, cooldowns, presets, then the marketplace) and only then write a plugin. If something is not possible, say so and offer the closest thing. Save useful facts about a server with notes. Every change can be undone with changes.`;

/** The full working guide, returned by get_jnbot_reference section "guide". */
export const MCP_GUIDE = `# Working with JNbot

## Words the user knows
- Profile: one Minecraft server setup with its own alts, settings and automations. Use its "name", not the profileKey.
- Plugin: a program that does a job (for example farming). Action: a small plugin that does one thing on one online bot, used as a step in chains and triggers.
- Chain: actions that run step by step on each selected alt in turn. Setup code (optional JavaScript) tunes the chain per alt.
- Trigger: "when something happens to a bot (a chat message, a kick, low health…), do something".
- Cooldown: a timer a plugin sets (a kit claimable once a day). Auto-run runs the plugin when it is ready.
- Schedule: runs a plugin or chain at a set time, once or repeating.
- Preset: a saved set of settings for a plugin, picked per run.
Say "the change" for an operation, "the plugin that's running" for a run, "settings" for options. Times are the user's local time ("now" in get_plugin mode "automations"); say "tomorrow at 9:00", not timestamps. When done, say in one or two sentences what changed and where to find it (Plugins, Dashboard for chains/cooldowns/schedules, Triggers).

## Bots
- Targets are { profileKey, account }. Find a stored alt with get_alts (query), connect it with control_bot action "join", and use control_bot for chat, movement, world and inventory actions. accounts ["*"] = every online bot.
- get_bot_state with include ["events"] explains recent kicks, deaths and disconnects. waitFor waits for the next chat message, menu, kick… instead of polling.

## Automations
- get_plugin mode "automations" lists triggers, chains (with setup code and their own options), cooldowns, schedules and alt tags; save_automation creates, updates or deletes each kind. Run a chain with run_plugin pluginId "chain:<id>"; its own option values use get_plugin / save_plugin mode "options" with pluginId "chain:<id>".
- Prefer a chain's setup code over a new plugin when the user only wants to tweak existing steps (change a step's settings, skip a step). Read ChainAPI in get_jnbot_reference "pluginApi" first.
- "Every day at 8" is a schedule; "again as soon as it's ready" is auto-run on its cooldown.
- Presets: read with get_plugin mode "options", write with save_plugin mode "options" and preset, run with run_plugin preset.

## Profiles and alts
- get_profile lists profiles and shows one's settings; save_profile creates, copies or edits one (read it first, change only what was asked). Marketplace profiles are read-only: offer an editable copy (copyFrom). A server with a marketplace profile is installed from there instead.
- New server: save_profile with host and detect. A bot joins and finds the gamemodes, how to join each, the version and whether it is premium. A premium server needs a premium alt (detect.account): ask which one.
- save_alts adds, edits or removes alts and tags (all or nothing). You cannot see or set passwords; the user enters them in JNbot. To import many alts, write a plugin that calls script.requestAltUpdate.
- Profile settings (version, join delays, proxy, kick rules): get_profile shows appSettings; save_app_settings changes the user's values.

## Marketplace
get_marketplace searches what others shared and shows items with their code. Look there before writing something new and read similar items as examples. Say what you found and ask before installing with install_marketplace_item.

## Writing plugins
- Read get_jnbot_reference "authoring" first, and any API section you need. Add options for anything the user may want to change, then save with save_plugin; do not just show code. scriptType "action" is only for async function main(bot, settings, args = []).
- Do not guess how a server looks: a plugin that reads a menu, chat, scoreboard or sign must match the real format. Check notes first. If still unknown, ask once: "Can I join with <alt> and look myself, or can you show me?" If the user said not to, write it with the simplest assumption and say what you assumed.
- Looking is read-only: join, go where needed, open the menu or run the read-only command and read it with get_bot_state or inspect_world. Never click, buy, sell, confirm, trade, drop or use anything while looking; close the menu after. Ask first if getting there could cost something. This is about you looking, not about the plugin: its code does what the task needs without extra safety checks.
- Use an alt the user picked for this server (notes); otherwise ask once and save it with notes key "alt for testing".
- Save what you learned (menu title, row or lore layout, example values) with notes, write the plugin for exactly that format, then test it: run_plugin, then diagnose_run for its logs and errors, and fix what fails. To change a plugin, send edits (find/replace) with its pluginId: keep the user's structure and code, change only what was asked, and keep it simple ("Keep it simple" in "authoring").

## Profile UI
A Profile UI plugin gives a profile its own look in the app: views in the player profile, a dashboard section, a bot panel tab, or a full sidebar page (for example server stats, leaderboards, plugin dashboards or quick buttons).
- Read get_jnbot_reference "profileUi" first. It is JSX with built-in components and hooks (no HTML, no imports). Save it with save_plugin scriptType "profileUi" and network (the API hosts it fetches).
- Turn any UI extension on or off for a profile with save_plugin mode "extension" (works on built-in and marketplace profiles too); editable profiles can also list their own extensions in save_profile profileUi.
- Pair a bot plugin with a UI extension using script.ui.set(key, value) in the plugin and usePluginData(pluginId, key) in the UI. For live bot state, use selective useBotData(username, 'info' | 'inventory' | 'chat') only where needed.
- Put API keys and choices in options (an api key option with secret: true). When a required option is empty, show a short message with a Button that calls app.openOptions().
- Give useFetch a staleTime that fits the data (minutes for stats) so it does not spend the API's rate limit. Use usePlatform() for a narrow mobile layout.
- save_plugin renders every view once with sample data and returns render errors; fix them and save again. For runtime errors after saving, call diagnose_run with the extension's pluginId. Then tell the user where to look (the dashboard, sidebar page, player profile, or bot tab).

## Plugins from recordings
A recording is the user doing a task by hand; replaying it repeats the exact moves, which breaks when anything moved.
- Read it with read_recording (never get_plugin source): the summary first, then the timeline or steps of a moment only for what the summary leaves open, and other takes to see what stays the same.
- Find the goal and the rule, not the coordinates: which kinds of things were targeted (and which similar ones were left alone), how the next target was picked (usually the nearest), when the player stopped, and what came before or after. Menus are found by title and item name, never slot numbers. If it stopped with work left nearby, it was cut short.
- Make what can change options with the recorded values as defaults: target types (with related kinds when unsure), search radius (a bit beyond how far the player went), commands, menu titles, item names, counts and delays.
- Write a BotMachine with one task per repeated action, guarded on what the bot sees, using bot.findBlockGroups, bot.goto and bot.mine. Say in plain words what it will do and what you assumed, then save and test it.

## When something is stuck or failing
- diagnose_run with only profileKey picks what failed most recently (recentProblems in get_jnbot_context; crashes survive restarts), else the running plugin or the online bots. It returns logs, crashes with the code around the failing line, settings and what each bot is doing.
- Nothing failed recently: reproduce it. Start the plugin the user means with run_plugin and call diagnose_run with its pluginId.
- An error usually explains itself. For a code error in an editable plugin, read the source with get_plugin mode "source", explain the cause plainly and save a fix with save_plugin edits.
- No error but the logs repeat or stop: the plugin waits for something. Look at the bot while stuck (open menu, chat, inventory, events with get_bot_state; the world with inspect_world; waitFor for what happens next) and compare with what the code expects.
- Fix the cause with the smallest change: help the bot (close a menu, respawn, move, rejoin), change a setting, restart the run, or edit the code if it is editable and wrong. Profile scripts and built-in plugins are not editable: use settings and the bots, and if it is a bug, give the user a short report for its author.
- After a fix, check again with diagnose_run or get_bot_state waitFor.

## Minecraft client, launcher, servers, proxy & Discord
- minecraft_launcher sets up the user's Minecraft client: pick a version, search/install/remove Fabric mods or modpacks, launch/stop an instance, and read crash_report when a launch crashes so you can fix mod or version issues.
- minecraft_client reads a live connected JNbot Minecraft client (list, state) and, when the user grants client control permission, controls it (control), starts/pauses/resumes/stops recordings, replays recordings, and checks/trains the optional AI brain.
- minecraft_server manages hosted/local Minecraft servers (list, detail, logs, create with EULA confirmation, start/stop/restart/delete, console commands, Modrinth server plugins, invites).
- app_services checks/starts/stops JNbot Proxy and Discord Bot (and updates Discord allowed/blocked roles; tokens are never shown).
- build_structure creates, inspects (mode "get"), patches (mode "patch" with JSON Patch ops), or checks materials (mode "materials", optionally diffed against a bot or live client inventory) for the build open in Builder.
- navigate opens a page in JNbot for the user after you finish setting something up.

## Memory and history
notes in get_jnbot_context are facts from earlier conversations. Save new ones with notes (short; update instead of duplicating; never passwords or keys). changes lists what assistants changed and undoes one when the user wants something back.`;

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
  private readonly appServices: McpAppServices;
  private readonly mcClient: McpMinecraftClient;
  private readonly mcLauncher: McpMinecraftLauncher;
  private readonly mcServer: McpMinecraftServer;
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
  private currentBuild?: BuildSpec;

  constructor(
    private readonly scriptHandler: ScriptHandler,
    private readonly macros: Macros,
  ) {
    this.botBridge = new McpBotBridge(scriptHandler);
    this.pluginInstaller = new McpPluginInstaller(macros, this.storage.directory);
    this.plugins = new McpPluginService(scriptHandler);
    this.notes = new McpNotes(this.storage.directory);
    this.profiles = new McpProfiles(scriptHandler);
    this.appServices = new McpAppServices(scriptHandler);
    this.mcClient = new McpMinecraftClient(scriptHandler);
    this.mcLauncher = new McpMinecraftLauncher(scriptHandler);
    this.mcServer = new McpMinecraftServer(scriptHandler);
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

  /** Swap the relay link for a new one. Assistants re-add it and pair again. */
  resetRemoteLink(): McpStatus {
    const restart = this.mode === 'remote';
    if (restart) this.relayClient.stop();
    this.relayPairings.clear();
    this.storage.resetInstallationId();
    if (restart) this.relayClient.start();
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
        async (uri) => ({ contents: [{ uri: uri.href, text: String(this.getReference(section).content) }] }),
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
        include: ['chat', 'events'],
      })),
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
      `Create a JNbot plugin: ${request}\n\nFirst read get_jnbot_reference sections "guide" and "authoring" and any API section you need, add options for adjustable behaviour, save it with save_plugin and test it.`);
    prompt('plugin-from-recording', 'Plugin from a recording', 'Turn something you recorded into a plugin that also works when things are somewhere else.', ({ request }) =>
      `Make a JNbot plugin from my recording: ${request}\n\nRead get_jnbot_reference section "guide" ("Plugins from recordings"). Find the recording with get_plugin mode "list" (language "recording"; if I did not say which, take the most recently edited one) and read it with read_recording. Work out the goal behind what I did, not the exact moves, then write the plugin.`);
    prompt('create-trigger', 'Create a trigger', 'Create a trigger that reacts to a bot event.', ({ request }) =>
      `Create a JNbot trigger: ${request}\n\nCall get_jnbot_context and get_plugin mode "automations" first, then save it with save_automation.`);
    prompt('build-chain', 'Build a chain', 'Build a chain of actions that runs on every selected alt.', ({ request }) =>
      `Build a JNbot chain: ${request}\n\nCall get_jnbot_context, get_plugin mode "actions" for the available actions and mode "automations" for alt tags. Use setup code only when the steps alone cannot do it. Then save it with save_automation.`);
    prompt('schedule', 'Schedule a plugin', 'Run a plugin or chain at a set time, or whenever its cooldown is ready.', ({ request }) =>
      `Set this up in JNbot: ${request}\n\nCall get_jnbot_context and get_plugin modes "list" and "automations". Use a schedule for fixed times, or turn on auto-run on an existing cooldown for "as soon as it's ready", then save it with save_automation.`);
    prompt('debug-run', 'Fix a stuck plugin', 'Find out why a plugin or bot is stuck, shows errors or is not working, and fix it.', ({ request }) =>
      `Help me with this in JNbot: ${request}\n\nDo not ask me for code or logs: call get_jnbot_context (see recentProblems and activeRuns), then diagnose_run, and read the plugin source with get_plugin mode "source" if the code is wrong. Explain the cause simply, fix it with the smallest change (help the bot, change a setting, restart, or edit the code only if the plugin is editable), and check again that it works.`);
  }

  tools(client: McpClientContext): McpToolDefinition[] {
    return createMcpTools(this, client);
  }

  // ===========================================================================
  // Tool Execution Helpers
  // ===========================================================================

  async submit(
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
    return this.awaitOperation(client, operation.operationId, INLINE_WAIT_MS);
  }

  /**
   * Waits for an operation and returns only what the model needs: the result,
   * the error, or how to keep waiting.
   */
  async awaitOperation(client: McpClientContext, operationId: string, ms: number) {
    const operation = await this.operations.wait(client.id, operationId, ms);
    if (!operation) throw new McpInputError('Unknown operationId.', { field: 'operationId', correction: 'Use the operationId of a pending change from this conversation; finished changes are kept for an hour.' });
    const { status, summary, result, error } = operation;
    if (status === 'succeeded') return { status, ...(result === undefined ? {} : { result }) };
    if (TERMINAL.includes(status))
      return { status, summary, error: error ?? { code: status, message: status === 'denied' ? 'The user denied this change.' : 'The change was cancelled.' } };
    return {
      status,
      operationId,
      summary,
      next: status === 'awaiting_approval'
        ? 'Waiting for the user to approve it in JNbot (AI Assistants → Approvals). Tell them once, then call get_operation with this operationId until it is done.'
        : 'Still running. Call get_operation with this operationId; it waits for the result.',
    };
  }

  /** control_bot: one action on one or more bots. */
  controlBot(client: McpClientContext, args: Record<string, unknown>) {
    const action = String(args.action);
    const input = (args.input as Record<string, unknown> | undefined) ?? {};
    const join = action === 'join';
    // A join may name stored alts that are not online, so `*` only means online bots.
    const targets = this.targets(args);
    const what = action === 'chat' ? `say "${String(input.message ?? '').slice(0, 80)}"` : action.replace(/_/g, ' ');
    return this.submit(
      client,
      'control_bot',
      'control',
      this.operationTarget(targets),
      args,
      () => this.forEachTarget(targets, (target) => join
        ? this.botBridge.joinLogical(client.id, this.runtimeFor(client, target.profileKey), target, {
            version: input.version ? String(input.version) : undefined,
            login: input.login === undefined ? true : Boolean(input.login),
            gamemode: input.gamemode ? String(input.gamemode) : undefined,
          })
        : this.botBridge.action(target, BOT_ACTIONS[action].id, input)),
      { summary: `${targets.length === 1 ? targets[0].account : `${targets.length} bots`}: ${what}` },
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

  target(args: Record<string, unknown>): McpBotTarget {
    return {
      profileKey: String(args.profileKey),
      account: String(args.account),
    };
  }

  async readState(client: McpClientContext, args: Record<string, unknown>) {
    const target = this.target(args);
    this.assertProfile(client, target.profileKey);
    const include = (args.include as string[] | undefined) ?? [];
    const since = args.since as string | undefined;
    // The event first, then the state it left the bot in.
    const event = args.waitFor ? await this.botBridge.wait(target, args.waitFor as Record<string, unknown>) : undefined;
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
      ...(event === undefined ? {} : { event }),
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
    const profileKey = String(args.profileKey);
    this.assertProfile(client, profileKey);
    const data = this.scriptHandler.settings?.JNdata?.data?.[profileKey];
    const pluginData = this.scriptHandler.settings?.getProfileSettings?.(profileKey)?.pluginData;
    const list = this.macros.toList();
    const activeExtensions = new Set(
      enabledExtensions(data?.profileUiActions, list, pluginData, data?.disallowedPlugins).map(({ pluginId }) => pluginId),
    );
    // Keep the list small; source and options modes return a plugin in full.
    const plugins = list.map(({ pluginId, name, description, scriptType, language, editedAt }) => ({
      pluginId,
      name,
      description,
      scriptType,
      language,
      editedAt,
      ...(scriptType === 'profileUi' ? { enabled: activeExtensions.has(pluginId) } : {}),
    }));
    return { plugins };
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
          scriptType: (normalizedArgs.scriptType as 'script' | 'action' | 'profileUi') ?? 'script',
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
      : mode === 'extension'
        ? `${normalizedArgs.enabled ? 'Turned on' : 'Turned off'} UI extension ${pluginName}`
        : mode === 'schema'
          ? `Changed which settings ${pluginName} has`
          : `${pluginId ? 'Updated' : 'Created'} plugin ${pluginName}`;
    return this.submit(client, 'save_plugin', 'plugins', target, normalizedArgs, () => this.changes.track({
      clientName: client.name,
      summary,
      profileKey: target?.profileKey,
      plugin: mode === 'options' || mode === 'extension' ? undefined : { pluginId },
    }, async () => {
      if (mode === 'extension') {
        const profileKey = String(normalizedArgs.profileKey);
        this.assertProfile(client, profileKey);
        return this.plugins.setExtensionEnabled(profileKey, String(normalizedArgs.pluginId), Boolean(normalizedArgs.enabled));
      }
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
          scriptType: (normalizedArgs.scriptType as 'script' | 'action' | 'profileUi') ?? 'script',
          source: String(normalizedArgs.source),
          optionSchema: normalizedArgs.optionSchema as any,
          targetPluginId: normalizedArgs.pluginId ? String(normalizedArgs.pluginId) : undefined,
          network: normalizedArgs.network as string[] | undefined,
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
    if (!info) throw new McpInputError('Plugin not found.', { field: 'pluginId', correction: 'Use a pluginId from get_plugin mode "list". Profile scripts and built-in plugins cannot be edited.' });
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
      network: args.network ?? info.network,
    };
  }

  private pluginName(pluginId: string) {
    return this.macros.readPluginInfo(pluginId)?.name ?? pluginId;
  }

  runPlugin(client: McpClientContext, args: Record<string, unknown>) {
    const runtime = this.runtimeFor(client, String(args.profileKey));
    if (args.mode === 'stop') {
      const run = runtime.activeScripts.getScript(Number(args.runId));
      if (!run) throw new McpInputError('That run is not active.', { field: 'runId', correction: 'Running plugins and their runId are in get_jnbot_context activeRuns.' });
      return this.submit(client, 'run_plugin', 'plugins', { profileKey: runtime.profileKey, account: `run:${args.runId}` }, args, async () => {
        await run.stop();
        return { stopped: true };
      }, { summary: `Stop ${run.name ?? 'a running plugin'}` });
    }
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

  notesTool(client: McpClientContext, args: Record<string, unknown>) {
    const profileKey = String(args.profileKey);
    this.assertProfile(client, profileKey);
    if (args.key === undefined) return { notes: this.notes.list(profileKey, args.query as string | undefined) };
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
          ...(notes.some(({ text }) => text.length > 300) ? { notesTruncated: 'Call notes for the full text.' } : {}),
        }
      : {};
  }

  changesTool(client: McpClientContext, args: Record<string, unknown>) {
    if (!args.revert) return { changes: this.changes.list(this.allowedProfiles(client), Number(args.limit) || 20) };
    return this.revertChange(client, String(args.revert), Boolean(args.force), args);
  }

  getProfile(client: McpClientContext, args: Record<string, unknown>) {
    const profileKey = args.profileKey as string | undefined;
    if (!profileKey) return { profiles: this.profiles.list(this.allowedProfiles(client)) };
    this.assertProfile(client, profileKey);
    return this.profiles.view(profileKey);
  }

  saveProfile(client: McpClientContext, args: Record<string, unknown>) {
    const { detect, ...input } = args as ProfileInput & { detect?: { account?: string } };
    if (input.profileKey) this.assertProfile(client, input.profileKey);
    if (input.copyFrom) this.assertProfile(client, input.copyFrom);
    const creating = !input.profileKey;
    const device = creating && client.permissions.profiles !== '*' ? this.deviceById(client.id) : undefined;
    if (creating && client.permissions.profiles !== '*' && !device)
      throw new Error('permission_denied: this assistant can only use its own profile.');
    const summary = `${detect ? 'Set up' : creating ? (input.copyFrom ? 'Copied' : 'Created') : 'Edited'} profile ${input.name ?? input.profileKey ?? input.host ?? ''}`.trim();
    const target = input.profileKey ? { profileKey: input.profileKey, account: 'profile' } : undefined;
    const store = (profile: ProfileInput) => profile.dryRun
      ? this.profiles.save(profile)
      : this.changes.track({ clientName: client.name, summary, profileKey: profile.profileKey, snapshot: 'profile' }, async () => {
        const result = this.profiles.save(creating && !profile.copyFrom ? await withServerIcon(profile) : profile);
        // A client limited to some profiles gets the one it created. Read the grant again:
        // it may have changed while the change waited for approval.
        const current = device && this.deviceById(device.id);
        const granted = current?.permissions.profiles;
        if (current && Array.isArray(granted) && result.profileKey && !granted.includes(result.profileKey))
          this.scriptHandler.deviceHandler.updateDevice(current.id, {
            permissions: { ...current.permissions, profiles: [...granted, result.profileKey] },
          });
        return result;
      });
    if (!detect) return input.dryRun ? store(input) : this.submit(client, 'save_profile', 'profiles', target, args, async () => store(input), { summary });
    // Detecting joins the server with a bot, so it always runs as a change.
    return this.submit(client, 'save_profile', 'profiles', target, args, async () => {
      const detection = await detectServer(
        { host: input.host!, port: input.port ?? 25565, account: detect.account },
        this.scriptHandler.settings.JNdata.versions,
      );
      if (detection.needsAccount) return { saved: false, detection };
      // What the caller gave wins over what was found.
      const profile = applyServerDetection(
        { ...(creating && !input.copyFrom && { name: input.host }), onlineMode: detection.onlineMode, ...input } as ServerDetectionDraft & ProfileInput,
        detection,
      );
      return { detection: detection.summary, ...(await store({ ...profile, joinBehaviours: { ...profile.joinBehaviours, ...input.joinBehaviours } })) };
    }, { summary });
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

  private revertChange(client: McpClientContext, changeId: string, force: boolean, args: Record<string, unknown>) {
    const profileKey = this.changes.profileOf(changeId);
    const target = profileKey ? { profileKey, account: 'changes' } : undefined;
    const pack = this.changes.isProfileChange(changeId) ? 'profiles' : 'plugins';
    return this.submit(client, 'changes', pack, target, args, async () =>
      this.changes.revert(changeId, force), { summary: 'Undo a change' });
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
  async validatePlugin(draft: { source: string; scriptType?: 'script' | 'action' | 'profileUi'; optionSchema?: unknown }) {
    try {
      const optionSchema = validatePluginOptionSchema(draft.optionSchema ?? []);
      // TSX also accepts plain JSX; phone and browser backends only compile JavaScript.
      const language = draft.scriptType === 'profileUi' && process.env.JNBOT_MOBILE_RUNTIME !== 'true' ? 'ts' : undefined;
      return await this.pluginInstaller.validate({ source: draft.source, language, scriptType: draft.scriptType, optionSchema }, false);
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

  /** Show a build in the Builder page; kept until the page picks it up (it may not be open yet). */
  openBuild(spec: BuildSpec) {
    this.currentBuild = spec;
    this.pendingBuild = spec;
    this.scriptHandler.windowHandler.sendToAll('BUILDER_SPEC', spec);
  }

  setCurrentBuild(spec: BuildSpec) {
    this.currentBuild = spec;
  }

  takePendingBuild() {
    const spec = this.pendingBuild;
    this.pendingBuild = undefined;
    return spec;
  }

  async buildTool(client: McpClientContext, args: Record<string, unknown>) {
    return buildStructure(args as BuildToolArgs, {
      getCurrent: () => this.currentBuild,
      setCurrent: (spec) => { this.currentBuild = spec; },
      open: (spec) => this.openBuild(spec),
      readInventory: async ({ profileKey, account, clientId }) => {
        if (clientId) return this.mcClient.readInventoryCounts(clientId);
        if (profileKey && account) {
          this.assertProfile(client, profileKey);
          const inv = await this.withReadTimeout(this.botBridge.inventory({ profileKey, account })) as {
            items?: Array<{ name?: string; count?: number }>;
            slots?: Array<{ name?: string; count?: number } | null>;
          };
          const counts = new Map<string, number>();
          for (const item of inv?.items ?? inv?.slots ?? []) {
            if (!item?.name || !item.count) continue;
            const name = item.name.replace(/^minecraft:/, '');
            counts.set(name, (counts.get(name) ?? 0) + item.count);
          }
          return counts;
        }
        return undefined;
      },
    });
  }

  navigate(args: Record<string, unknown>) {
    return this.appServices.navigate(args.page as AppPage, args.id as string | undefined);
  }

  private assertObserve(client: McpClientContext) {
    if (client.permissions.mcp.observe !== 'allow') {
      throw new Error('This client is not permitted to view JNbot data.');
    }
  }

  appServicesTool(client: McpClientContext, args: Record<string, unknown>) {
    const service = String(args.service) as 'proxy' | 'discord';
    const action = String(args.action) as 'status' | 'start' | 'stop' | 'set_roles';
    const profileKey = String(args.profileKey);
    const runtime = this.runtimeFor(client, profileKey);

    if (action === 'status') {
      this.assertObserve(client);
      return service === 'proxy'
        ? this.appServices.proxyStatus(runtime.profileId, profileKey)
        : this.appServices.discordStatus(runtime.profileId, profileKey);
    }

    const label = service === 'proxy' ? 'JNbot Proxy' : 'Discord bot';
    const summary = action === 'set_roles'
      ? `Update Discord bot roles on ${profileKey}`
      : `${action === 'start' ? 'Start' : 'Stop'} ${label} on ${profileKey}`;
    return this.submit(
      client,
      'app_services',
      'plugins',
      undefined,
      args,
      async () => {
        if (service === 'proxy') {
          return action === 'start'
            ? this.appServices.startProxy(runtime.profileId, profileKey)
            : this.appServices.stopProxy(runtime.profileId, profileKey);
        }
        if (action === 'start') return this.appServices.startDiscord(runtime.profileId, profileKey);
        if (action === 'stop') return this.appServices.stopDiscord(runtime.profileId, profileKey);
        return this.appServices.setDiscordRoles(
          runtime.profileId,
          profileKey,
          args.roles as string[] | undefined,
          args.blockedRoles as string[] | undefined,
        );
      },
      { summary },
    );
  }

  async minecraftClientTool(client: McpClientContext, args: Record<string, unknown>) {
    const mode = String(args.mode);
    const clientId = args.clientId as string | undefined;

    if (mode === 'list') {
      this.assertObserve(client);
      return this.mcClient.list();
    }
    if (mode === 'state') {
      this.assertObserve(client);
      return this.withReadTimeout(this.mcClient.state(clientId, (args.include as string[] | undefined) ?? []));
    }
    if (mode === 'brain_status') {
      this.assertObserve(client);
      return this.mcClient.brainStatus(String(args.pluginId));
    }
    if (mode === 'brain_train') {
      return this.submit(
        client,
        'minecraft_client',
        'plugins',
        undefined,
        args,
        () => this.mcClient.brainTrain(String(args.pluginId)),
        { summary: `Train AI brain for recording ${args.pluginId}` },
      );
    }

    // All live Minecraft client control, recording, and replay actions require explicit `client` permission.
    const action = args.action as ClientControlAction | undefined;
    const summary = mode === 'control'
      ? `Control Minecraft client: ${String(action ?? 'action').replace(/_/g, ' ')}`
      : mode === 'replay_start'
        ? `Replay recording ${args.pluginId} on Minecraft client`
        : mode === 'session_control'
          ? `${String(args.sessionAction)} automation session ${args.sessionId}`
          : `${mode.replace(/_/g, ' ')} on Minecraft client`;

    return this.submit(
      client,
      'minecraft_client',
      'client',
      undefined,
      args,
      async () => {
        if (mode === 'control') {
          return this.mcClient.runAction(clientId, action!, (args.input as Record<string, unknown> | undefined) ?? {});
        }
        if (mode === 'record_start') return this.mcClient.startRecording(clientId, args.pluginId as string | undefined, args.name as string | undefined);
        if (mode === 'record_pause') return this.mcClient.pauseRecording(clientId);
        if (mode === 'record_resume') return this.mcClient.resumeRecording(clientId);
        if (mode === 'record_stop') return this.mcClient.stopRecording(clientId);
        if (mode === 'replay_start') {
          return this.mcClient.startReplay(
            clientId,
            String(args.pluginId),
            (args.spatialMode as 'absolute' | 'relative' | undefined) ?? 'absolute',
          );
        }
        return this.mcClient.controlSession(
          String(args.sessionId),
          args.sessionAction as 'pause' | 'resume' | 'stop',
        );
      },
      { summary },
    );
  }

  async minecraftLauncherTool(client: McpClientContext, args: Record<string, unknown>) {
    const mode = String(args.mode);
    if (mode === 'status') {
      this.assertObserve(client);
      return this.mcLauncher.status();
    }
    if (mode === 'versions') {
      this.assertObserve(client);
      return this.mcLauncher.versions();
    }
    if (mode === 'mods') {
      this.assertObserve(client);
      return this.mcLauncher.mods(args.version as string | undefined);
    }
    if (mode === 'search_mods') {
      this.assertObserve(client);
      return this.mcLauncher.searchMods({
        query: String(args.query),
        version: args.version as string | undefined,
        type: args.type as 'mod' | 'modpack' | undefined,
        limit: args.limit as number | undefined,
      });
    }
    if (mode === 'crash_report') {
      this.assertObserve(client);
      return this.mcLauncher.crashReport(args.instanceId as string | undefined, args.limit as number | undefined);
    }

    const profileKey = args.profileKey as string | undefined;
    const runtime = profileKey ? this.runtimeFor(client, profileKey) : undefined;
    const summary = mode === 'launch'
      ? `Launch Minecraft ${args.version ?? ''} as ${args.username ?? 'saved alt'}`.trim()
      : mode === 'stop'
        ? `Stop Minecraft instance ${args.instanceId}`
        : mode === 'install_mod'
          ? `Install ${args.type ?? 'mod'} ${args.modId} for MC ${args.version}`
          : mode === 'remove_mod'
            ? `Remove ${args.type ?? 'mod'} ${args.modId} from MC ${args.version}`
            : 'Update Minecraft launcher settings';

    return this.submit(
      client,
      'minecraft_launcher',
      'control',
      undefined,
      args,
      async () => {
        if (mode === 'configure') {
          return this.mcLauncher.configure({
            ...(args.version !== undefined ? { version: String(args.version) } : {}),
            ...(args.username !== undefined ? { username: String(args.username) } : {}),
            ...(args.gamemode !== undefined ? { gamemode: args.gamemode as string | null } : {}),
            ...(args.ram !== undefined ? { ram: Number(args.ram) } : {}),
            ...(args.autoJoin !== undefined ? { autoJoin: Boolean(args.autoJoin) } : {}),
          });
        }
        if (mode === 'install_mod') {
          return this.mcLauncher.installMod({
            modId: String(args.modId),
            version: String(args.version),
            type: args.type as 'mod' | 'modpack' | undefined,
            isProject: args.isProject as boolean | undefined,
            loader: args.loader as string | undefined,
          });
        }
        if (mode === 'remove_mod') {
          return this.mcLauncher.removeMod({
            modId: String(args.modId),
            version: String(args.version),
            type: args.type as 'mod' | 'modpack' | undefined,
            isProject: args.isProject as boolean | undefined,
            loader: args.loader as string | undefined,
          });
        }
        if (mode === 'launch') {
          return this.mcLauncher.launch(
            {
              ...(args.version !== undefined ? { version: String(args.version) } : {}),
              ...(args.username !== undefined ? { username: String(args.username) } : {}),
              ...(args.gamemode !== undefined ? { gamemode: args.gamemode as string | null } : {}),
              ...(args.ram !== undefined ? { ram: Number(args.ram) } : {}),
              ...(args.autoJoin !== undefined ? { autoJoin: Boolean(args.autoJoin) } : {}),
            },
            runtime ? { profileId: runtime.profileId, profileKey: runtime.profileKey } : undefined,
          );
        }
        const stopProfileId = runtime?.profileId
          ?? this.scriptHandler.minecraftManager.profileIdForInstance(String(args.instanceId))
          ?? 0;
        return this.mcLauncher.stop(String(args.instanceId), stopProfileId);
      },
      { summary },
    );
  }

  async minecraftServerTool(client: McpClientContext, args: Record<string, unknown>) {
    const mode = String(args.mode);
    const serverId = args.serverId as string | undefined;

    if (mode === 'list') {
      this.assertObserve(client);
      return this.mcServer.list();
    }
    if (mode === 'detail') {
      this.assertObserve(client);
      return this.mcServer.detail(String(serverId));
    }
    if (mode === 'logs') {
      this.assertObserve(client);
      return this.mcServer.logs(String(serverId), args.limit as number | undefined);
    }
    if (mode === 'plugins') {
      this.assertObserve(client);
      return this.mcServer.plugins(String(serverId));
    }
    if (mode === 'search_plugins') {
      this.assertObserve(client);
      return this.mcServer.searchPlugins(String(serverId), String(args.query), args.limit as number | undefined);
    }
    if (mode === 'invite') {
      this.assertObserve(client);
      return this.mcServer.invite(String(serverId));
    }

    const summary = mode === 'create'
      ? `Create Minecraft server "${args.name}" (${args.version})`
      : mode === 'command'
        ? `Run server command "${String(args.command).slice(0, 80)}"`
        : mode === 'delete'
          ? `Delete Minecraft server ${serverId}`
          : `${mode.replace(/_/g, ' ')} Minecraft server ${serverId ?? ''}`.trim();

    return this.submit(
      client,
      'minecraft_server',
      'control',
      undefined,
      args,
      async () => {
        if (mode === 'create') {
          return this.mcServer.create({
            name: String(args.name),
            version: String(args.version),
            memoryMB: args.memoryMB as number | undefined,
            onlineMode: args.onlineMode as boolean | undefined,
            eulaAccepted: Boolean(args.eulaAccepted),
          });
        }
        if (mode === 'start') return this.mcServer.start(String(serverId));
        if (mode === 'stop') return this.mcServer.stop(String(serverId));
        if (mode === 'restart') return this.mcServer.restart(String(serverId));
        if (mode === 'delete') return this.mcServer.remove(String(serverId), Boolean(args.deleteFiles));
        if (mode === 'command') return this.mcServer.command(String(serverId), String(args.command));
        if (mode === 'install_plugin') return this.mcServer.installPlugin(String(serverId), String(args.projectId), args.versionId as string | undefined);
        if (mode === 'remove_plugin') return this.mcServer.removePlugin(String(serverId), String(args.projectId));
        return this.mcServer.joinInvite(String(args.invite));
      },
      { summary },
    );
  }

  getReference(section: string) {
    if (section === 'guide') return { section, content: MCP_GUIDE };
    if (section === 'authoring') return { section, content: JNBOT_MCP_CONTEXT };
    if (section === 'builder') return { section, content: builderGuide() };
    if (section === 'profileUi') return { section, content: PROFILE_UI_TYPES };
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
        mcp: { enabled: true, observe: 'allow', control: 'allow', client: 'ask', code: 'deny', plugins: 'allow', profiles: 'allow' },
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

/** Like the profile wizard: a new profile without an icon gets the server's, and its colour. */
async function withServerIcon(profile: ProfileInput): Promise<ProfileInput> {
  if (profile.icon !== undefined || !profile.host) return profile;
  const { favicon } = await getServerStatus(profile.host.trim(), profile.port ?? 25565).catch(() => ({ favicon: undefined }));
  if (!favicon) return profile;
  const color = profile.color ?? saturatedColor(nativeImage.createFromDataURL(favicon).resize({ width: 16, height: 16 }).toBitmap(), true);
  return { ...profile, icon: favicon, ...(color && { color }) };
}
