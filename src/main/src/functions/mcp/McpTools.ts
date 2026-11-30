import * as z from 'zod/v4';
import type { ClientPermissions } from '../../../../common/clientPermissions';
import { pluginOptionSchemaArgument } from '../../../../common/pluginOptions';
import { JNBOT_REFERENCE_SECTION_IDS } from '../../../../common/pluginMcpReferenceSource';
import type McpManager from './McpManager';
import { MAX_NOTE_KEY, MAX_NOTE_TEXT } from './McpNotes';
import { APP_PAGES } from './McpAppServices';
import { CLIENT_CONTROL_ACTIONS } from './McpMinecraftClient';
import { PLUGIN_DESCRIPTION_MAX, PLUGIN_NAME_MAX } from '../../../../common/pluginInfoLimits';
import { SHARE_KINDS } from '../../../../common/share';

export type McpPack = 'observe' | 'control' | 'client' | 'code' | 'plugins' | 'profiles';

/** How long get_operation waits for a pending change; the relay gives up after 20 seconds. */
const OPERATION_POLL_MS = 15_000;

export interface McpClientContext {
  id: string;
  name: string;
  token: string;
  permissions: ClientPermissions;
  createdAt?: number;
  lastActivityAt?: number;
}

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  pack?: McpPack;
  schema: z.ZodTypeAny;
  readOnly?: boolean;
  handler: (args: Record<string, unknown>, client: McpClientContext) => Promise<unknown> | unknown;
}

// Common parameter schemas
const profileKeyInput = z.string().min(1).max(160).describe('Profile key returned by get_jnbot_context.');
const accountInput = z.string().min(1).max(64).describe('Exact account name for an active bot or the account to join.');
export const targetSchema = {
  profileKey: profileKeyInput,
  account: accountInput,
};

/** One bot (`account`) or several (`accounts`, `["*"]` = every active bot in the profile). */
export const multiTargetSchema = {
  profileKey: profileKeyInput,
  account: accountInput.optional(),
  accounts: z.array(z.string().min(1).max(64)).min(1).max(100).optional().describe('Several active bot accounts instead of account. ["*"] targets every active bot in the profile.'),
};
const requireAccount = (value: { account?: string; accounts?: string[] }, ctx: z.RefinementCtx) => {
  if (!value.account && !value.accounts)
    ctx.addIssue({ code: 'custom', path: ['account'], message: 'Provide account or accounts.' });
};

export const requestKey = z.string().min(1).max(120).optional().describe('Optional idempotency key. Reuse it only when retrying the same write.');
export const pluginId = z.string().regex(/^[a-z0-9]+$/i).describe('Plugin ID from get_plugin mode "list" or save_plugin.');
const runnablePluginId = z.string().regex(/^(chain:)?[a-z0-9]+$/i).describe('Plugin ID from get_plugin mode "list", or chain:<id> from get_plugin mode "automations" to run a chain.');
const presetInput = z.string().min(1).max(60).optional().describe('Preset id or name (see get_plugin mode "options"). Defaults to the Default preset.');

const chainNext = z.string().regex(/^(next|nextAlt|retryAlt|stop|step:\w+)$/).optional();
export const chainStepSchema = z.object({
  id: z.string().max(40).optional().describe('Step id, used by step:<id> jumps. Defaults to its 1-based index.'),
  name: z.string().max(80).optional(),
  scriptId: z.string().min(1).max(80).describe('Action pluginId from get_plugin mode "actions".'),
  options: z.record(z.string(), z.unknown()).optional().describe('Option overrides for this step. Text values may use {key} placeholders filled from earlier steps.'),
  onSuccess: chainNext.describe('next (default), nextAlt, retryAlt, stop, or step:<id>.'),
  onFail: chainNext.describe('Same choices as onSuccess. A step fails when its action throws or returns false.'),
}).strict();

export const triggerSchema = z.object({
  id: z.string().max(40).optional().describe('Existing trigger id to update. Omit to create.'),
  name: z.string().max(80).optional(),
  event: z.string().describe('Event id; see triggerEvents in get_plugin mode "automations".'),
  enabled: z.boolean().optional(),
  filter: z.string().max(300).optional().describe('Event filter: text, /regex/i, player names, or a number depending on the event.'),
  actions: z.array(z.object({
    type: z.enum(['notification', 'discord', 'chat', 'scriptAction', 'log']),
    webhook: z.string().max(300).optional(),
    message: z.string().max(256).optional().describe('Chat text; may use {bot}, {player}, {message}, {reason}, {health}, {item}, {count}.'),
    id: z.string().max(80).optional().describe('Action pluginId for scriptAction.'),
    preset: z.string().max(60).optional(),
    directory: z.string().max(300).optional(),
  }).strict()).min(1).max(10),
  alts: z.array(z.string().max(64)).max(200).optional().describe('Limit to these accounts. Empty with no tags = every bot.'),
  tags: z.array(z.string().max(64)).max(50).optional(),
  cooldown: z.number().min(0).max(86_400).optional().describe('Minimum seconds between two runs on the same bot.'),
}).strict();

const localTimeInput = z.string().max(40).describe('The user\'s local date and time, like 2026-11-23T09:00 (no timezone). get_plugin mode "automations" returns "now" in the same format.');

export const cooldownSchema = z.object({
  id: z.string().min(1).max(40).describe('Cooldown id from get_plugin mode "automations". Plugins create cooldowns themselves; this only edits them.'),
  name: z.string().min(1).max(60).optional(),
  durationMinutes: z.number().int().min(1).max(525_600).optional().describe('How long the cooldown lasts, in minutes (60 = 1 hour, 1440 = 1 day).'),
  readyAt: localTimeInput.optional().describe('When it is ready again, in the user\'s local time like 2026-11-23T09:00.'),
  restart: z.boolean().optional().describe('Start the countdown again from now (ready after durationMinutes).'),
  autoRun: z.boolean().optional().describe('Run its plugin automatically whenever the cooldown is ready.'),
  options: z.record(z.string(), z.unknown()).optional().describe('Plugin option overrides used when it runs; {} removes them. Option ids come from get_plugin mode "options".'),
}).strict();

export const scheduleSchema = z.object({
  id: z.string().max(40).optional().describe('Existing schedule id to update. Omit to create.'),
  name: z.string().min(1).max(60).optional().describe('Required when creating.'),
  pluginId: runnablePluginId.optional().describe('Plugin to run (get_plugin mode "list") or chain:<id>. Required when creating.'),
  runAt: localTimeInput.optional().describe('First (or only) run, in the user\'s local time like 2026-11-23T09:00. Must be in the future. Required when creating.'),
  repeat: z.object({
    every: z.number().int().min(1).max(100_000),
    unit: z.enum(['minute', 'hour', 'day', 'week']),
  }).strict().nullable().optional().describe('Repeat interval, e.g. { every: 1, unit: "day" }. null makes it a one-time run.'),
  enabled: z.boolean().optional().describe('Defaults to true. A disabled schedule does not run.'),
  options: z.record(z.string(), z.unknown()).optional().describe('Plugin option overrides for these runs, e.g. { "$preset": "<preset id>" } to use a preset.'),
}).strict();

const plainPluginId = z.string().regex(/^[a-z0-9]+$/i).describe('Plugin ID from get_plugin mode "list".');
const hexColor = z.string().regex(/^#[\da-f]{6}$/i).describe('Hex color like #E6BF4C.');
const itemName = z.string().trim().min(1).max(40);
const accountName = z.string().trim().regex(/^[A-Za-z0-9_]{3,16}$/, 'Use a Minecraft username: 3–16 letters, digits or underscores.');

export const joinBehaviourSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('auto') }).strict(),
  z.object({ kind: z.literal('direct') }).strict(),
  z.object({ kind: z.literal('command'), command: z.string().trim().min(1).max(256) }).strict(),
  z.object({
    kind: z.literal('selector'),
    hotbarSlot: z.number().int().min(1).max(9),
    pick: z.enum(['name', 'slot']).describe('name: click the menu item named like the gamemode; slot: click staticSlot.'),
    staticSlot: z.number().int().min(0).max(53).optional().describe('Menu slot; required when pick is slot.'),
  }).strict(),
  z.object({ kind: z.literal('action'), pluginId: plainPluginId.describe('Action plugin that joins the gamemode; it gets the gamemode as its first arg.') }).strict(),
]);

export const saveProfileSchema = z.object({
  profileKey: profileKeyInput.optional().describe('Profile to edit. Omit to create one.'),
  copyFrom: profileKeyInput.optional().describe('Create an editable copy of this profile (for example a built-in one) instead of an empty profile.'),
  name: z.string().trim().min(1).max(60).optional().describe('Display name. Required to create without copyFrom.'),
  host: z.string().trim().min(1).max(253).regex(/^[^\s/:]+$/, 'Give the address without port or protocol.').optional().describe('Server address without port. Required to create without copyFrom.'),
  port: z.number().int().min(1).max(65535).optional().describe('Defaults to 25565.'),
  onlineMode: z.boolean().optional().describe('true for premium (Microsoft) servers, false for cracked ones.'),
  shortName: z.string().trim().max(12).optional(),
  icon: z.string().max(2000).nullable().optional().describe('HTTP(S) image URL, or null for none.'),
  color: hexColor.optional(),
  ips: z.array(z.string().trim().min(1).max(253)).max(20).optional().describe('Other addresses of the server; host is always included.'),
  gamemodes: z.array(z.string().regex(/^[a-z\d]+$/i, 'Letters and digits only.').max(40)).min(1).max(50).optional().describe('The full gamemode list. Removing a gamemode also removes its ranks, gkits and join method.'),
  kitGamemodes: z.array(z.string().max(40)).max(50).optional().describe('Full list of gamemodes that have gkits.'),
  defaultGamemode: z.string().max(40).optional(),
  ranksGkits: z.record(z.string().max(40), z.object({
    ranks: z.record(itemName, z.object({ price: z.number().min(0), color: hexColor }).strict()).optional().describe('The gamemode\'s full rank list: { name: { price, color } }.'),
    gkits: z.record(itemName, z.number().min(0)).optional().describe('The gamemode\'s full gkit list: { name: price }.'),
  }).strict().nullable()).optional().describe('Per gamemode. Gamemodes and lists left out keep theirs; null clears a gamemode\'s ranks and gkits.'),
  joinBehaviours: z.record(z.string().max(40), joinBehaviourSchema.nullable()).optional().describe('How bots get into each gamemode after joining the server: auto (detect), direct (the server puts them there), command, selector (hotbar menu) or action (plugin). Gamemodes left out keep theirs; null resets to auto.'),
  scripts: z.array(z.object({ pluginId: plainPluginId, hidden: z.boolean().optional().describe('Hide from the dashboard; still usable by chains.') }).strict()).max(100).optional().describe('The full, ordered list of plugins on the profile\'s dashboard.'),
  disallowedPlugins: z.array(plainPluginId).max(200).optional().describe('Full list of plugins that may not run on this profile.'),
  botExtension: plainPluginId.nullable().optional().describe('Plugin loaded into every bot of this profile to extend or override bot methods; null removes it.'),
  profileUi: z.array(plainPluginId).max(20).optional().describe('The profile\'s own UI extensions (scriptType profileUi), in order: views for the player profile, dashboard and bot panel. Replaces the list; [] removes them.'),
  appSettingsDefaults: z.record(z.string(), z.unknown()).optional().describe('Replaces the profile\'s default app settings. Keys: version, ip, port, serverIpRotation, retryOnLoginFail, auto_v4guard, autoResourcePackAccept, joinServerTimeout, join_delay, join_delay_premium, delay_between_actions (ms), kickBehaviour { defaultAction, rules: [{ id, kickMessage, action }] } with action 0|1|2, proxy { enabled, urls }.'),
  detect: z.object({
    account: accountName.optional().describe('A stored premium alt, signed in to Microsoft in JNbot, to look with.'),
  }).strict().optional().describe('First let a bot join host to find the gamemodes and how to join each, the version and whether it is premium; fields you give win over what it finds. Takes up to a minute. A premium server returns needsAccount and saves nothing: ask which premium alt to look with and call again with detect.account. With dryRun it only looks.'),
  dryRun: z.boolean().optional().describe('Only validate and return the resulting profile; nothing is saved.'),
  requestKey,
}).strict().superRefine((value, ctx) => {
  if (value.detect && !value.host)
    ctx.addIssue({ code: 'custom', path: ['host'], message: 'detect needs host.' });
  if (value.profileKey && value.copyFrom)
    ctx.addIssue({ code: 'custom', path: ['copyFrom'], message: 'copyFrom creates a new profile; leave out profileKey.' });
  if (!value.profileKey && !value.copyFrom && !value.detect)
    for (const field of ['name', 'host'] as const) if (!value[field])
      ctx.addIssue({ code: 'custom', path: [field], message: `Creating a profile requires ${field}.` });
});

export const saveAltsSchema = z.object({
  profileKey: profileKeyInput,
  upsert: z.array(z.object({
    account: accountName.describe('Alt to add, or the stored alt to edit.'),
    rename: accountName.optional().describe('New username for an existing alt.'),
    premium: z.boolean().optional().describe('Microsoft account. New alts default to the server\'s onlineMode.'),
    ranks: z.record(z.string().max(40), itemName.nullable()).optional().describe('{ gamemode: rank } from get_profile ranksGkits; null removes. Gamemodes left out keep theirs.'),
    gkits: z.record(z.string().max(40), z.array(itemName).max(50)).optional().describe('{ gamemode: [gkit names] } replaces that gamemode\'s gkits; [] clears.'),
  }).strict()).max(200).optional(),
  remove: z.array(z.string().trim().min(1).max(16)).max(200).optional().describe('Accounts to remove from this profile. Always confirm with the user first.'),
  tags: z.array(z.object({
    name: z.string().trim().min(1).max(40).describe('Tag to change; a new name creates it.'),
    rename: z.string().trim().min(1).max(40).optional(),
    color: hexColor.optional(),
    alts: z.array(z.string().trim().min(1).max(16)).max(1000).optional().describe('The tag\'s full account list.'),
    add: z.array(z.string().trim().min(1).max(16)).max(1000).optional(),
    remove: z.array(z.string().trim().min(1).max(16)).max(1000).optional(),
    delete: z.boolean().optional().describe('Delete the tag (not its alts). Confirm with the user first.'),
  }).strict()).max(50).optional().describe('Alt tags, used by chains, triggers and schedules to pick alts. Applied after upsert and remove.'),
  requestKey,
}).strict().refine((value) => value.upsert?.length || value.remove?.length || value.tags?.length, { message: 'Provide upsert, remove or tags.', path: ['upsert'] });

export const saveAppSettingsSchema = z.object({
  profileKey: profileKeyInput,
  values: z.record(z.string(), z.unknown()).optional().describe('Settings to change: version, ip, port, serverIpRotation, retryOnLoginFail, auto_v4guard, autoResourcePackAccept, joinServerTimeout, join_delay, join_delay_premium, delay_between_actions (ms), kickBehaviour { defaultAction, rules: [{ id, kickMessage, action }] } with action 0|1|2, proxy { enabled, urls }.'),
  reset: z.array(z.string().max(40)).max(20).optional().describe('Settings to set back to the profile\'s default.'),
  requestKey,
}).strict().refine((value) => Object.keys(value.values ?? {}).length || value.reset?.length, { message: 'Provide values or reset.', path: ['values'] });

const missingForMode = (ctx: z.RefinementCtx, mode: string, field: string) =>
  ctx.addIssue({ code: 'custom', path: [field], message: `mode "${mode}" requires ${field}.` });

/** Flat schemas intentionally expose every property to MCP inspectors. */
const optionsPluginId = runnablePluginId.describe('Plugin ID from get_plugin mode "list". In options mode, chain:<id> reads or writes a chain\'s own options.');
const plainPluginOnly = (value: { mode: string; pluginId?: string }, ctx: z.RefinementCtx) => {
  if (value.mode !== 'options' && value.pluginId?.startsWith('chain:'))
    ctx.addIssue({ code: 'custom', path: ['pluginId'], message: 'chain:<id> only works in options mode; change chains with save_automation.' });
};

export const getPluginSchema = z.object({
  mode: z.enum(['list', 'source', 'options', 'actions', 'automations']).describe('list: installed plugins (id, name, type, description, and enabled for profileUi on this profile); source: one plugin in full with its source and option schema; options: saved values, presets and schema (also for chain:<id>); actions: action plugins in a profile; automations: a profile\'s triggers, chains (with setup code), cooldowns, schedules, alt tags and the trigger events.'),
  pluginId: optionsPluginId.optional(),
  profileKey: profileKeyInput.optional(),
  preset: presetInput,
}).strict().superRefine((value, ctx) => {
  if (['source', 'options'].includes(value.mode) && !value.pluginId) missingForMode(ctx, value.mode, 'pluginId');
  if (['list', 'options', 'actions', 'automations'].includes(value.mode) && !value.profileKey) missingForMode(ctx, value.mode, 'profileKey');
  plainPluginOnly(value, ctx);
});

export const savePluginSchema = z.object({
  mode: z.enum(['source', 'schema', 'options', 'extension']).describe('source: create or update source and schema; schema: update only the option schema; options: update one profile’s saved option values; extension: turn a UI extension (profileUi) on or off for one profile.'),
  name: z.string().trim().min(1).max(PLUGIN_NAME_MAX).optional().describe('Plugin display name. Required to create a plugin; an update keeps the current name.'),
  source: z.string().min(1).max(512 * 1024).optional().describe('Complete JavaScript or TypeScript plugin source. To change an existing plugin, prefer edits.'),
  edits: z.array(z.object({
    find: z.string().min(1).max(64 * 1024).describe('Exact text in the current source; must occur exactly once.'),
    replace: z.string().max(64 * 1024),
  }).strict()).min(1).max(50).optional().describe('Source mode with pluginId: find/replace edits applied in order to the current source, instead of sending the whole source.'),
  scriptType: z.enum(['script', 'action', 'profileUi']).optional().describe('script runs independently; action must export async function main(bot, settings, args = []); profileUi is a JSX view for the app (get_jnbot_reference "profileUi"). Required to create a plugin.'),
  network: z.array(z.string().trim().toLowerCase().regex(/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'A host like api.example.com or *.example.com.')).max(20).optional().describe('profileUi only: the sites it may fetch (hosts, *.example.com includes subdomains). An update keeps the current list.'),
  language: z.enum(['js', 'ts']).optional().describe('Source language. Defaults to js.'),
  description: z.string().max(PLUGIN_DESCRIPTION_MAX).optional().describe('Optional short plugin description.'),
  pluginId: optionsPluginId.optional(),
  optionSchema: pluginOptionSchemaArgument.optional(),
  profileKey: profileKeyInput.optional(),
  values: z.record(z.string(), z.unknown()).optional().describe('Saved option values keyed by option id. Required by options mode.'),
  replace: z.boolean().optional().describe('In options mode, replace all saved values instead of merging. Defaults to false.'),
  preset: z.string().min(1).max(60).optional().describe('In options mode, write to this preset (id or name). A new name creates the preset from the Default values.'),
  enabled: z.boolean().optional().describe('In extension mode, whether the UI extension is shown on this profile.'),
  dryRun: z.boolean().optional().describe('In source mode, only validate and return a diff against the current source; nothing is saved.'),
  requestKey,
}).strict().superRefine((value, ctx) => {
  plainPluginOnly(value, ctx);
  if (value.mode === 'source') {
    if (!value.pluginId) for (const field of ['name', 'source', 'scriptType'] as const) if (!value[field]) missingForMode(ctx, value.mode, field);
    if (value.pluginId && !value.source === !value.edits)
      ctx.addIssue({ code: 'custom', path: ['edits'], message: 'An update needs either source or edits.' });
  }
  if (value.mode === 'schema') {
    if (!value.pluginId) missingForMode(ctx, value.mode, 'pluginId');
    if (value.optionSchema === undefined) missingForMode(ctx, value.mode, 'optionSchema');
  }
  if (value.mode === 'options') {
    for (const field of ['profileKey', 'pluginId', 'values'] as const) if (value[field] === undefined) missingForMode(ctx, value.mode, field);
  }
  if (value.mode === 'extension') {
    for (const field of ['profileKey', 'pluginId', 'enabled'] as const) if (value[field] === undefined) missingForMode(ctx, value.mode, field);
  }
});

export const inspectWorldSchema = z.object({
  ...targetSchema,
  mode: z.enum(['nearby_entities', 'block_at', 'find_blocks']).describe('nearby_entities: bounded loaded entities; block_at: one loaded block; find_blocks: matching loaded blocks.'),
  maxDistance: z.number().min(1).max(64).optional().describe('Search radius in blocks. Defaults to 32; maximum 64.'),
  limit: z.number().int().min(1).max(100).optional().describe('Maximum result count. Defaults depend on mode; maximum 100.'),
  x: z.number().optional().describe('Block X coordinate. Required by block_at.'),
  y: z.number().optional().describe('Block Y coordinate. Required by block_at.'),
  z: z.number().optional().describe('Block Z coordinate. Required by block_at.'),
  name: z.string().min(1).max(100).optional().describe('Minecraft block name, with or without minecraft:. Required by find_blocks.'),
}).strict().superRefine((value, ctx) => {
  if (value.mode === 'block_at') for (const field of ['x', 'y', 'z'] as const) if (value[field] === undefined) missingForMode(ctx, value.mode, field);
  if (value.mode === 'find_blocks' && !value.name) missingForMode(ctx, value.mode, 'name');
});

/** control_bot actions: the bot worker action each one runs, and its input for the tool description. */
export const BOT_ACTIONS: Record<string, { id: string; input?: string }> = {
  join: { id: 'join', input: '{ gamemode?, version?, login? } (any stored alt; reuses an online bot)' },
  leave: { id: 'botLeave' },
  chat: { id: 'botChat', input: '{ message } (chat text or /command)' },
  movement: { id: 'botMovement', input: '{ movement: forward|back|left|right, state: boolean, duration?: ms, jump?, sprint?, sneak? }' },
  look: { id: 'botLook', input: '{ yaw, pitch, mode?: absolute|relative } in degrees' },
  pathfind: { id: 'botPathfind', input: '{ x, y, z, radius? }' },
  stop_pathfinding: { id: 'botStopPathfinding' },
  clear_movement: { id: 'botClearMovement' },
  join_gamemode: { id: 'botJoinGamemode', input: '{ gamemode }' },
  respawn: { id: 'botRespawn' },
  break_block: { id: 'botBreakBlock', input: '{ x, y, z }' },
  place_block: { id: 'botPlaceBlock', input: '{ x, y, z, face?: up|down|north|south|east|west }' },
  activate_item: { id: 'botActivateItem', input: '{ ticks? }' },
  swing_arm: { id: 'botSwingArm', input: '{ hand?: left|right }' },
  attack_nearest: { id: 'botAttackNearest', input: '{ entityName?, maxDistance? }' },
  interact_nearest: { id: 'botInteractNearest', input: '{ entityName?, maxDistance? }' },
  eat: { id: 'botEat' },
  set_hotbar: { id: 'botSetHotbar', input: '{ slot: 1-9 }' },
  drop_held_item: { id: 'botDropHeldItem', input: '{ entireStack? }' },
  equip_item: { id: 'botEquipItem', input: '{ itemName, destination: hand|head|torso|legs|feet|off-hand }' },
  open_inventory: { id: 'botOpenInventory' },
  close_window: { id: 'botCloseWindow' },
  window_click: { id: 'botWindowClick', input: '{ slotId: number|string, button?, mode? }' },
  transfer_items: { id: 'botTransferItems', input: '{ mode: trade|gift|window, username? (trade/gift) }' },
};

const BOT_ACTION_INPUTS = Object.entries(BOT_ACTIONS)
  .map(([name, { input }]) => (input ? `${name} ${input}` : name))
  .join('; ');

const REFERENCE_SECTIONS = ['guide', ...JNBOT_REFERENCE_SECTION_IDS, 'builder', 'profileUi'] as const;

export function isPackPermitted(permissions: ClientPermissions, pack?: McpPack): boolean {
  if (!pack) return true;
  if (pack === 'observe') return permissions.mcp.observe === 'allow';
  return permissions.mcp[pack] !== 'deny';
}

/**
 * Creates all MCP tool definitions and binds them to the manager and calling client.
 */
export function createMcpTools(manager: McpManager, client: McpClientContext): McpToolDefinition[] {
  const read = (
    name: string,
    title: string,
    description: string,
    schema: z.ZodTypeAny,
    handler: McpToolDefinition['handler'],
  ): McpToolDefinition => ({
    name,
    title,
    description,
    schema,
    handler,
    pack: 'observe',
    readOnly: true,
  });

  const write = (
    name: string,
    title: string,
    description: string,
    pack: McpPack,
    schema: z.ZodTypeAny,
    handler: McpToolDefinition['handler'],
  ): McpToolDefinition => ({
    name,
    title,
    description,
    pack,
    schema,
    handler,
  });

  const tools: McpToolDefinition[] = [
    // ---------------------------------------------------------------------------
    // Observe
    // ---------------------------------------------------------------------------
    read(
      'get_jnbot_context',
      'Get JNbot context',
      'Start here. Permitted profiles (name to use with the user, gamemodes), alt counts, online bots, running plugins, saved notes, and recentProblems: plugins that crashed or logged errors recently, also runs that already ended.',
      z.object({ profileKey: profileKeyInput.optional() }).strict(),
      (args, requestClient) => {
        const profileKey = args.profileKey as string | undefined;
        if (profileKey) manager.assertProfile(requestClient, profileKey);
        return manager.getBotBridge().context(profileKey ? [profileKey] : manager.allowedProfiles(requestClient))
          .map((profile) => ({ ...profile, ...manager.contextNotes(profile.profileKey) }));
      },
    ),

    read(
      'get_bot_state',
      'Get bot state',
      'One online bot: connection, health, food, position, gamemode, held item and open window. include adds chat, inventory, players or events (kicks, deaths, disconnects, errors, opened windows). waitFor first waits (max 15 s) for the next event, e.g. a server reply in chat or a menu opening, instead of polling.',
      z.object({
        ...targetSchema,
        include: z.array(z.enum(['chat', 'inventory', 'players', 'events'])).max(4).optional(),
        since: z.string().max(20).optional().describe('Only chat and events after this cursor (from a previous response).'),
        waitFor: z.object({
          event: z.enum(['chat', 'window', 'inventory', 'gamemode', 'health', 'death', 'spawn', 'kicked', 'disconnect']),
          match: z.string().max(200).optional().describe('Only chat or reasons containing this text, or matching /regex/i.'),
          // The relay gives up after 20 seconds, so a wait must end well before that.
          timeoutMs: z.number().int().min(100).max(15_000).optional().describe('Defaults to 15000.'),
        }).strict().optional(),
      }).strict(),
      (args, requestClient) => manager.readState(requestClient, args),
    ),

    read(
      'inspect_world',
      'Inspect world',
      'Loaded world data around one online bot: nearby_entities, block_at (one position) or find_blocks (matching blocks).',
      inspectWorldSchema,
      (args, requestClient) => manager.inspectWorld(requestClient, args),
    ),

    read(
      'diagnose_run',
      'Diagnose a plugin or bot',
      'Use first when a plugin or bot is stuck, does nothing or fails; never ask the user for code or logs. With only profileKey it picks the plugin that failed most recently, else the newest run or the online bots. runId or pluginId (also after the run ended) or account narrow it. Returns what each bot is doing (standing still, pathfinding, open menu, prompts, recent chat, kicks, deaths), the plugin\'s recent logs and crashes with the code around the failing line, its settings, whether its code is editable, and hints.',
      z.object({
        profileKey: profileKeyInput,
        runId: z.number().int().positive().optional(),
        pluginId: z.string().regex(/^[a-z0-9]+$/i).optional(),
        account: z.string().min(1).max(64).optional(),
      }).strict(),
      (args, requestClient) => manager.diagnose(requestClient, args),
    ),

    {
      name: 'notes',
      title: 'Server notes',
      description: 'Notes about a profile\'s server kept between conversations (get_jnbot_context shows them shortened). Without key: read them (query filters). With key and text: save a fact (a command, warp, menu layout, what gets alts kicked, a preference); an existing key is replaced, empty text deletes it. Never save passwords or keys.',
      pack: 'observe',
      schema: z.object({
        profileKey: profileKeyInput,
        query: z.string().max(100).optional(),
        key: z.string().trim().min(1).max(MAX_NOTE_KEY).optional().describe('Short topic, like "sell command".'),
        text: z.string().max(MAX_NOTE_TEXT).optional().describe('The fact in a sentence or two. Empty deletes the note.'),
      }).strict().refine((value) => (value.key === undefined) === (value.text === undefined), { message: 'Saving needs both key and text.', path: ['text'] }),
      handler: (args, requestClient) => manager.notesTool(requestClient, args),
    },

    {
      name: 'get_operation',
      title: 'Get operation',
      description: 'Wait for a change that was still pending (for example waiting for the user\'s approval). Waits up to 15 s for it to finish and returns its result; call again while it is still pending.',
      readOnly: true,
      schema: z.object({ operationId: z.string().uuid() }).strict(),
      handler: (args) => manager.awaitOperation(client, String(args.operationId), OPERATION_POLL_MS),
    },

    // ---------------------------------------------------------------------------
    // Control
    // ---------------------------------------------------------------------------
    write(
      'control_bot',
      'Control bots',
      `Make one bot (account) or several (accounts, ["*"] = every online bot) do something. join connects a stored alt; every other action needs an online bot. Actions and their input: ${BOT_ACTION_INPUTS}.`,
      'control',
      z.object({
        ...multiTargetSchema,
        action: z.enum(Object.keys(BOT_ACTIONS) as [string, ...string[]]),
        input: z.record(z.string(), z.unknown()).optional().describe('The action\'s input, as listed in the description.'),
        requestKey,
      }).strict().superRefine(requireAccount),
      (args) => manager.controlBot(client, args),
    ),

    write(
      'run_bot_script',
      'Run bot script',
      'Run one-shot JavaScript against one online bot, for short targeted checks or tasks; plugin code belongs in save_plugin.',
      'code',
      z.object({
        ...targetSchema,
        purpose: z.string().min(1).max(240).describe('Shown to the user for approval.'),
        code: z.string().min(1).max(16 * 1024),
        timeoutMs: z.number().int().min(1_000).max(120_000).optional().describe('Defaults to 60000.'),
        requestKey,
      }).strict(),
      (args) => manager.submit(
        client,
        'run_bot_script',
        'code',
        manager.target(args),
        args,
        () => manager.getBotBridge().script(manager.target(args), String(args.code), Number(args.timeoutMs) || 60_000),
        { summary: `Run code on ${args.account}: ${args.purpose}` },
      ),
    ),

    // ---------------------------------------------------------------------------
    // Plugins & automations
    // ---------------------------------------------------------------------------
    {
      name: 'get_plugin',
      title: 'Get plugin',
      description: 'Read plugins: list (installed plugins with ids), source, options (saved values, presets and schema; also chain:<id>), actions (action plugins usable in chains and triggers) or automations (a profile\'s triggers, chains, cooldowns, schedules, alt tags, trigger events and the user\'s current time). Before writing a plugin read get_jnbot_reference section "authoring".',
      pack: 'plugins',
      readOnly: true,
      schema: getPluginSchema,
      handler: (args, requestClient) => manager.getPlugin(requestClient, args),
    },

    write(
      'save_plugin',
      'Save plugin',
      'Create or update a plugin or action (mode source), only its option schema (schema), one profile\'s saved option values or a preset (options), or turn a UI extension on/off for a profile (extension). Create with name, source and scriptType; update with pluginId and edits (find/replace) or the full source. An update keeps what you leave out. Source is checked before saving. Can be undone with changes.',
      'plugins',
      savePluginSchema,
      (args) => manager.savePlugin(client, args),
    ),

    {
      name: 'read_recording',
      title: 'Read recording',
      description: 'Read a recording (a plugin with language "recording") without filling your context. summary (default, 1-2k tokens) has what was done to which blocks, mobs, menus and items, the repeating loop, the block groups worked on and their order, movement, and the world and inventory before and after. timeline pages one line per phase; steps pages the raw steps. fromSec/toSec zoom in, offset pages, take reads another example of the same task.',
      pack: 'plugins',
      readOnly: true,
      schema: z.object({
        pluginId,
        detail: z.enum(['summary', 'timeline', 'steps']).optional(),
        take: z.string().max(80).optional().describe('Another take from the summary\'s otherTakes.'),
        fromSec: z.number().min(0).optional(),
        toSec: z.number().min(0).optional(),
        offset: z.number().int().min(0).optional().describe('nextOffset from the previous page.'),
        limit: z.number().int().min(1).max(200).optional().describe('Page size (defaults 60 phases / 40 steps).'),
      }).strict(),
      handler: (args) => manager.readRecording(args),
    },

    write(
      'run_plugin',
      'Run or stop plugin',
      'run: start a plugin or chain (chain:<id>); the result has its runId. action: run an action plugin on online bots (account or accounts). stop: stop a running plugin by runId. Use diagnose_run to follow a run\'s logs and errors.',
      'plugins',
      z.object({
        mode: z.enum(['run', 'action', 'stop']),
        profileKey: profileKeyInput,
        pluginId: runnablePluginId.optional(),
        runId: z.number().int().positive().optional().describe('stop: the run to stop.'),
        account: z.string().max(64).optional(),
        accounts: multiTargetSchema.accounts,
        args: z.array(z.unknown()).max(50).optional().describe('action: positional arguments.'),
        preset: presetInput,
        optionOverrides: z.record(z.string(), z.unknown()).optional().describe('Option values for this run only.'),
        requestKey,
      }).strict().superRefine((value, ctx) => {
        if (value.mode === 'stop' ? !value.runId : !value.pluginId)
          missingForMode(ctx, value.mode, value.mode === 'stop' ? 'runId' : 'pluginId');
        if (value.mode === 'action') requireAccount(value, ctx);
      }),
      (args) => manager.runPlugin(client, args),
    ),

    write(
      'save_automation',
      'Save automation',
      `Create, update (with its id) or delete (deleteId) one automation in a profile. Read get_plugin mode "automations" first.
- trigger: "when <event> happens on <bots>, run <actions>".
- chain: action plugins run one after another on every selected alt. Optional setup code runs per alt before the steps (chain, bot and options in scope; see ChainAPI in get_jnbot_reference "pluginApi"). Optional config gives the chain its own options (plugin optionSchema format), set with save_plugin mode "options" and pluginId chain:<id>. Omitted setup/config are kept; null removes them.
- cooldown: edit a cooldown a plugin created (name, duration, ready time, restart, auto-run, option overrides).
- schedule: run a plugin or chain at a set time, once or repeating.`,
      'plugins',
      z.object({
        profileKey: profileKeyInput,
        kind: z.enum(['trigger', 'chain', 'cooldown', 'schedule']),
        trigger: triggerSchema.optional(),
        chain: z.object({
          id: z.string().max(40).optional().describe('Existing chain id to update. Omit to create.'),
          name: z.string().min(1).max(80),
          steps: z.array(chainStepSchema).min(1).max(50),
          options: z.object({
            gamemode: z.string().max(80).optional().describe('Gamemode to join first.'),
            description: z.string().max(300).optional(),
            altRange: z.tuple([z.string().nullable(), z.string().nullable()]).optional().describe('[first alt, last alt]; null = from the start / to the end.'),
            withTags: z.array(z.string()).optional().describe('Only alts with these tag ids, in that order.'),
            ignoreAlts: z.array(z.string()).optional(),
            withRanks: z.boolean().optional(),
            withGkits: z.boolean().optional(),
          }).strict().optional().describe('Which gamemode and alts. Omitted = every alt.'),
          setup: z.string().max(64 * 1024).nullable().optional().describe('JavaScript run per alt before the steps; await and return work.'),
          config: pluginOptionSchemaArgument.nullable().optional(),
        }).strict().optional().describe('The full chain (steps and options replace the current ones).'),
        cooldown: cooldownSchema.optional(),
        schedule: scheduleSchema.optional().describe('The schedule, or the fields to change when id is given.'),
        deleteId: z.string().max(40).optional().describe('Delete the automation of this kind with this id. Confirm with the user first.'),
        requestKey,
      }).strict().superRefine((value, ctx) => {
        if (!value.deleteId && !value[value.kind]) missingForMode(ctx, value.kind, value.kind);
      }),
      (args) => manager.saveAutomation(client, args),
    ),

    // ---------------------------------------------------------------------------
    // Marketplace
    // ---------------------------------------------------------------------------
    read(
      'get_marketplace',
      'Search marketplace',
      'Search plugins, bundles, profiles, chains and triggers other users shared and the JNbot team reviewed; check here before writing something new and use items as examples. Without id: matches (all query words must match; profileKey keeps items for that profile), with whether they are installed. With id (or a share link): what it contains and adds and its plugins\' code (shortened; pluginId gives one plugin\'s full code).',
      z.object({
        id: z.string().trim().min(1).max(300).optional(),
        query: z.string().trim().max(100).optional(),
        kind: z.enum(SHARE_KINDS).optional(),
        profileKey: profileKeyInput.optional(),
        pluginId: z.string().max(80).optional(),
        limit: z.number().int().min(1).max(50).optional().describe('Defaults to 20.'),
      }).strict(),
      (args, requestClient) => manager.getMarketplace(requestClient, args),
    ),

    // No pack: plugins or profiles permission is checked per kind.
    {
      name: 'install_marketplace_item',
      title: 'Install from marketplace',
      description: 'Install a marketplace item or share link: a plugin, bundle or profile, or a chain or trigger into profileKey. A plugin the user has with other code is kept and the shared one added as a copy. Unreviewed items, new publishers and plugin updates always wait for the user\'s approval. Tell the user what you install first.',
      schema: z.object({
        id: z.string().trim().min(1).max(300).describe('Item id from get_marketplace, or a share link.'),
        profileKey: profileKeyInput.optional().describe('Required for chains and triggers.'),
        requestKey,
      }).strict(),
      handler: (args) => manager.installMarketplaceItem(client, args),
    },

    // ---------------------------------------------------------------------------
    // Profiles & alts
    // ---------------------------------------------------------------------------
    read(
      'get_profile',
      'Get profile',
      'Without profileKey: every profile this client may use (also ones not open) and whether it is editable. With profileKey: its settings as save_profile takes them (server, gamemodes, ranks and gkits, join methods, dashboard and blocked plugins, default app settings) plus appSettings: the settings in use and which the user changed. Marketplace profiles are read-only.',
      z.object({ profileKey: profileKeyInput.optional() }).strict(),
      (args, requestClient) => manager.getProfile(requestClient, args),
    ),

    write(
      'save_profile',
      'Save profile',
      'Create a profile (name and host, or host with detect to find gamemodes, join methods, version and premium by joining it), copy one (copyFrom) or edit one (profileKey). Fields left out keep their value; lists replace the whole list. A marketplace profile cannot be edited: offer an editable copy. Can be undone with changes.',
      'profiles',
      saveProfileSchema,
      (args) => manager.saveProfile(client, args),
    ),

    read(
      'get_alts',
      'Get alts',
      'Find a profile\'s stored alts (query filters by name) with premium, whether a password is set (never the password), ranks, gkits and tags, plus the alt tags.',
      z.object({
        profileKey: profileKeyInput,
        query: z.string().trim().max(64).optional(),
        limit: z.number().int().min(1).max(500).optional().describe('Defaults to 100.'),
      }).strict(),
      (args, requestClient) => manager.getAlts(requestClient, args),
    ),

    write(
      'save_alts',
      'Save alts',
      'Add, edit (rename, premium, ranks, gkits) or remove alts, and create, edit or delete alt tags, all or nothing. Ranks and gkits must exist in the profile. Passwords cannot be set here. For a bulk import write a plugin that calls script.requestAltUpdate. Can be undone with changes.',
      'profiles',
      saveAltsSchema,
      (args) => manager.saveAlts(client, args),
    ),

    write(
      'save_app_settings',
      'Save profile settings',
      'Change or reset the user\'s own settings for one profile (Minecraft version, join delays, timeouts, proxy, kick rules); get_profile shows them under appSettings. Works on built-in profiles. Can be undone with changes.',
      'profiles',
      saveAppSettingsSchema,
      (args) => manager.saveAppSettings(client, args),
    ),

    // No pack: listing shows only this client's profiles; undoing checks plugins or profiles per change.
    {
      name: 'changes',
      title: 'Changes and undo',
      description: 'Without revert: what assistants changed recently (plugins, settings, automations, profiles, alts), newest first. With revert: undo that change; it fails when the same things changed again since (pass force only after the user agrees to lose those). Undoing a created plugin or profile deletes it: confirm first.',
      schema: z.object({
        revert: z.string().uuid().optional().describe('changeId to undo.'),
        force: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).optional().describe('Defaults to 20.'),
        requestKey,
      }).strict(),
      handler: (args, requestClient) => manager.changesTool(requestClient, args),
    },

    // ---------------------------------------------------------------------------
    // Reference & builder
    // ---------------------------------------------------------------------------
    read(
      'get_jnbot_reference',
      'Get JNbot reference',
      'Documentation on demand. guide: how to work with JNbot (plugins, recordings, debugging, automations; read it before larger tasks); authoring: how to write plugins and the main APIs (read before save_plugin); examples: complete example plugins; builder: the BuildSpec format for build_structure; profileUi: Profile UI plugins (a profile\'s own views in the app); the other sections are full API types. Never guess members that are not documented.',
      z.object({ section: z.enum(REFERENCE_SECTIONS) }).strict(),
      (args) => manager.getReference(String(args.section)),
    ),

    {
      name: 'build_structure',
      title: 'Build structure',
      description: 'Create, inspect, patch or check materials for a Minecraft BuildSpec (get_jnbot_reference "builder"). Modes: create (default with spec), get (read open build), patch (apply JSON Patch ops to open build), materials (block counts; pass profileKey+account or clientId to diff against inventory). Opens in Builder unless open is false; export saves .litematic/.schem.',
      pack: 'observe',
      schema: z.object({
        mode: z.enum(['create', 'get', 'patch', 'materials']).optional(),
        spec: z.record(z.string(), z.unknown()).optional(),
        ops: z.array(z.object({
          op: z.enum(['add', 'replace', 'remove', 'move', 'copy', 'test']),
          path: z.string(),
          from: z.string().optional(),
          value: z.unknown().optional(),
        }).strict()).min(1).max(100).optional().describe('JSON Patch ops for mode "patch".'),
        open: z.boolean().optional().describe('Defaults to true.'),
        views: z.array(z.enum(['top', 'south', 'north', 'east', 'west'])).max(5).optional().describe('Defaults to top and south.'),
        layers: z.array(z.number().int().min(0).max(400)).max(4).optional().describe('Y levels (from the bottom) to return as plans.'),
        export: z.enum(['litematic', 'schem']).optional(),
        profileKey: profileKeyInput.optional().describe('materials: bot profileKey to diff inventory.'),
        account: accountInput.optional().describe('materials: online bot account to diff inventory.'),
        clientId: z.string().min(1).max(120).optional().describe('materials: connected Minecraft client to diff inventory.'),
      }).strict(),
      handler: (args, requestClient) => manager.buildTool(requestClient, args),
    },

    // ---------------------------------------------------------------------------
    // App navigation, services, Minecraft client, launcher & servers
    // ---------------------------------------------------------------------------
    read(
      'navigate',
      'Navigate JNbot',
      'Open a page in the JNbot app for the user (e.g. after setting something up).',
      z.object({
        page: z.enum(APP_PAGES),
        id: z.string().min(1).max(160).optional().describe('Item id for code (pluginId), recording, proxy_recording, or mc_server.'),
      }).strict(),
      (args) => manager.navigate(args),
    ),

    {
      name: 'app_services',
      title: 'Proxy & Discord services',
      description: 'Check, start or stop JNbot Proxy and Discord Bot for a profile, or update Discord allowed/blocked roles (set_roles; tokens are never exposed).',
      schema: z.object({
        service: z.enum(['proxy', 'discord']),
        action: z.enum(['status', 'start', 'stop', 'set_roles']),
        profileKey: profileKeyInput,
        roles: z.array(z.string().min(1).max(64)).max(100).optional().describe('discord set_roles: allowed Discord role IDs.'),
        blockedRoles: z.array(z.string().min(1).max(64)).max(100).optional().describe('discord set_roles: blocked Discord role IDs.'),
        requestKey,
      }).strict().superRefine((v, ctx) => {
        if (v.action === 'set_roles' && v.service !== 'discord')
          ctx.addIssue({ code: 'custom', path: ['action'], message: 'set_roles is only for discord.' });
      }),
      handler: (args, requestClient) => manager.appServicesTool(requestClient, args),
    },

    {
      name: 'minecraft_client',
      title: 'Live Minecraft client & recordings',
      description: `Read or control a live JNbot Minecraft client, plus recordings/replays. Read modes (list, state, brain_status) need observe; control, record_*, replay_start and session_control require explicit client control permission. Control actions: ${CLIENT_CONTROL_ACTIONS.join(', ')}.`,
      schema: z.object({
        mode: z.enum([
          'list',
          'state',
          'control',
          'record_start',
          'record_pause',
          'record_resume',
          'record_stop',
          'replay_start',
          'session_control',
          'brain_status',
          'brain_train',
        ]),
        clientId: z.string().min(1).max(120).optional().describe('Client id or username (optional when only 1 client is connected).'),
        include: z.array(z.enum(['inventory', 'entities', 'players', 'lookingAt', 'tasks'])).max(5).optional().describe('state: extra data to include.'),
        action: z.enum(CLIENT_CONTROL_ACTIONS).optional().describe('control: action to run.'),
        input: z.record(z.string(), z.unknown()).optional().describe('control: action parameters.'),
        pluginId: pluginId.optional().describe('record_start (append take), replay_start, brain_status or brain_train.'),
        name: z.string().trim().min(1).max(80).optional().describe('record_start: name for a new recording.'),
        spatialMode: z.enum(['absolute', 'relative']).optional().describe('replay_start: positioning mode.'),
        sessionId: z.string().min(1).max(120).optional().describe('session_control: session id from list.'),
        sessionAction: z.enum(['pause', 'resume', 'stop']).optional().describe('session_control: action.'),
        requestKey,
      }).strict().superRefine((v, ctx) => {
        if (v.mode === 'control' && !v.action) missingForMode(ctx, v.mode, 'action');
        if (['replay_start', 'brain_status', 'brain_train'].includes(v.mode) && !v.pluginId) missingForMode(ctx, v.mode, 'pluginId');
        if (v.mode === 'session_control') {
          if (!v.sessionId) missingForMode(ctx, v.mode, 'sessionId');
          if (!v.sessionAction) missingForMode(ctx, v.mode, 'sessionAction');
        }
      }),
      handler: (args, requestClient) => manager.minecraftClientTool(requestClient, args),
    },

    {
      name: 'minecraft_launcher',
      title: 'Minecraft launcher & mods',
      description: 'Set up and launch the JNbot Minecraft client, manage Fabric mods/modpacks, and read crash_report to diagnose launch crashes.',
      schema: z.object({
        mode: z.enum(['status', 'versions', 'mods', 'search_mods', 'install_mod', 'remove_mod', 'configure', 'launch', 'stop', 'crash_report']),
        profileKey: profileKeyInput.optional().describe('launch/stop: profile to associate with.'),
        version: z.string().min(1).max(40).optional().describe('Minecraft version (e.g. "1.21.4").'),
        username: z.string().min(1).max(64).optional().describe('configure/launch: alt username.'),
        gamemode: z.string().max(64).nullable().optional(),
        ram: z.number().int().min(512).max(65536).optional().describe('Memory in MB.'),
        autoJoin: z.boolean().optional(),
        query: z.string().min(1).max(120).optional().describe('search_mods: Modrinth query.'),
        modId: z.string().min(1).max(120).optional().describe('install_mod/remove_mod: Modrinth projectId or version id.'),
        type: z.enum(['mod', 'modpack']).optional(),
        isProject: z.boolean().optional().describe('Defaults to true (Modrinth projectId).'),
        loader: z.string().max(32).optional().describe('Defaults to "fabric".'),
        instanceId: z.string().min(1).max(120).optional().describe('stop/crash_report: instance id from status.'),
        limit: z.number().int().min(1).max(200).optional(),
        requestKey,
      }).strict().superRefine((v, ctx) => {
        if (v.mode === 'search_mods' && !v.query) missingForMode(ctx, v.mode, 'query');
        if (['install_mod', 'remove_mod'].includes(v.mode)) {
          if (!v.modId) missingForMode(ctx, v.mode, 'modId');
          if (!v.version) missingForMode(ctx, v.mode, 'version');
        }
        if (v.mode === 'stop' && !v.instanceId) missingForMode(ctx, v.mode, 'instanceId');
      }),
      handler: (args, requestClient) => manager.minecraftLauncherTool(requestClient, args),
    },

    {
      name: 'minecraft_server',
      title: 'Hosted Minecraft servers',
      description: 'Manage local/hosted Minecraft servers: list, detail, logs, create (needs EULA confirmation), start/stop/restart/delete, console command, Modrinth server plugins, and tunnel invites.',
      schema: z.object({
        mode: z.enum([
          'list',
          'detail',
          'logs',
          'create',
          'start',
          'stop',
          'restart',
          'delete',
          'command',
          'plugins',
          'search_plugins',
          'install_plugin',
          'remove_plugin',
          'invite',
          'join_invite',
        ]),
        serverId: z.string().min(1).max(120).optional(),
        name: z.string().trim().min(1).max(80).optional().describe('create: server name.'),
        version: z.string().min(1).max(40).optional().describe('create: Minecraft version.'),
        memoryMB: z.number().int().min(512).max(65536).optional(),
        onlineMode: z.boolean().optional(),
        eulaAccepted: z.boolean().optional().describe('create: must be true after user accepts Minecraft EULA.'),
        deleteFiles: z.boolean().optional().describe('delete: also remove server files from disk.'),
        command: z.string().min(1).max(500).optional().describe('command: console command (no leading slash).'),
        query: z.string().min(1).max(120).optional().describe('search_plugins: Modrinth query.'),
        projectId: z.string().min(1).max(120).optional().describe('install_plugin/remove_plugin: Modrinth projectId.'),
        versionId: z.string().min(1).max(120).optional().describe('install_plugin: optional specific versionId.'),
        invite: z.string().min(1).max(500).optional().describe('join_invite: jnbot-mc invite code.'),
        limit: z.number().int().min(1).max(300).optional(),
        requestKey,
      }).strict().superRefine((v, ctx) => {
        if (['detail', 'logs', 'start', 'stop', 'restart', 'delete', 'command', 'plugins', 'search_plugins', 'install_plugin', 'remove_plugin', 'invite'].includes(v.mode) && !v.serverId) {
          missingForMode(ctx, v.mode, 'serverId');
        }
        if (v.mode === 'create') {
          if (!v.name) missingForMode(ctx, v.mode, 'name');
          if (!v.version) missingForMode(ctx, v.mode, 'version');
        }
        if (v.mode === 'command' && !v.command) missingForMode(ctx, v.mode, 'command');
        if (v.mode === 'search_plugins' && !v.query) missingForMode(ctx, v.mode, 'query');
        if (['install_plugin', 'remove_plugin'].includes(v.mode) && !v.projectId) missingForMode(ctx, v.mode, 'projectId');
        if (v.mode === 'join_invite' && !v.invite) missingForMode(ctx, v.mode, 'invite');
      }),
      handler: (args, requestClient) => manager.minecraftServerTool(requestClient, args),
    },
  ];

  return tools.filter((tool) => isPackPermitted(client.permissions, tool.pack));
}
