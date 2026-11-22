import * as z from 'zod/v4';
import type { ClientPermissions } from '../../../../common/clientPermissions';
import { pluginOptionSchemaArgument } from '../../../../common/pluginOptions';
import { JNBOT_REFERENCE_SECTION_IDS } from '../../../../common/pluginMcpReferenceSource';
import type McpManager from './McpManager';
import { buildStructure, builderGuide, type BuildToolArgs } from './McpBuilder';
import { MAX_NOTE_KEY, MAX_NOTE_TEXT } from './McpNotes';

export type McpPack = 'observe' | 'control' | 'code' | 'plugins';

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
export const pluginId = z.string().regex(/^[a-z0-9]+$/i).describe('Plugin ID returned by list_plugins or a prior save_plugin operation.');
const runnablePluginId = z.string().regex(/^(chain:)?[a-z0-9]+$/i).describe('Plugin ID from list_plugins, or chain:<id> from get_plugin mode "automations" to run a chain.');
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
  pluginId: runnablePluginId.optional().describe('Plugin to run (list_plugins) or chain:<id>. Required when creating.'),
  runAt: localTimeInput.optional().describe('First (or only) run, in the user\'s local time like 2026-11-23T09:00. Must be in the future. Required when creating.'),
  repeat: z.object({
    every: z.number().int().min(1).max(100_000),
    unit: z.enum(['minute', 'hour', 'day', 'week']),
  }).strict().nullable().optional().describe('Repeat interval, e.g. { every: 1, unit: "day" }. null makes it a one-time run.'),
  enabled: z.boolean().optional().describe('Defaults to true. A disabled schedule does not run.'),
  options: z.record(z.string(), z.unknown()).optional().describe('Plugin option overrides for these runs, e.g. { "$preset": "<preset id>" } to use a preset.'),
}).strict();

const missingForMode = (ctx: z.RefinementCtx, mode: string, field: string) =>
  ctx.addIssue({ code: 'custom', path: [field], message: `mode "${mode}" requires ${field}.` });

export const jnbotContextSchema = z.object({
  profileKey: profileKeyInput.optional().describe('Optional profile filter. Required when accountQuery is supplied because stored alts belong to a specific profile.'),
  accountQuery: z.string().trim().min(1).max(64).optional().describe('Case-insensitive text to find stored account names in profileKey. Returns at most 100 matching names, plus total and truncated. Use this before join_bot when the requested alt name is not already an active bot.'),
}).strict().superRefine((value, ctx) => {
  if (value.accountQuery && !value.profileKey) {
    ctx.addIssue({
      code: 'custom',
      path: ['profileKey'],
      message: 'profileKey is required when accountQuery is provided because stored alts belong to one profile.',
    });
  }
});

/** Flat schemas intentionally expose every property to MCP inspectors. */
const optionsPluginId = runnablePluginId.describe('Plugin ID from list_plugins. In options mode, chain:<id> reads or writes a chain\'s own options.');
const plainPluginOnly = (value: { mode: string; pluginId?: string }, ctx: z.RefinementCtx) => {
  if (value.mode !== 'options' && value.pluginId?.startsWith('chain:'))
    ctx.addIssue({ code: 'custom', path: ['pluginId'], message: 'chain:<id> only works in options mode; change chains with save_automation.' });
};

export const getPluginSchema = z.object({
  mode: z.enum(['source', 'options', 'actions', 'automations', 'authoring']).describe('source: plugin source; options: saved values, presets and schema (also for chain:<id>); actions: action plugins in a profile; automations: a profile\'s triggers, chains (with setup code), cooldowns, schedules, alt tags and the trigger events; authoring: plugin contract and guide.'),
  pluginId: optionsPluginId.optional(),
  profileKey: profileKeyInput.optional(),
  preset: presetInput,
  scriptType: z.enum(['script', 'action']).optional().describe('Optional authoring guide variant. Actions require async function main(bot, settings, args = []).'),
}).strict().superRefine((value, ctx) => {
  if (['source', 'options'].includes(value.mode) && !value.pluginId) missingForMode(ctx, value.mode, 'pluginId');
  if (['options', 'actions', 'automations'].includes(value.mode) && !value.profileKey) missingForMode(ctx, value.mode, 'profileKey');
  plainPluginOnly(value, ctx);
});

export const savePluginSchema = z.object({
  mode: z.enum(['source', 'schema', 'options']).describe('source: create or update source and schema; schema: update only the option schema; options: update one profile’s saved option values.'),
  name: z.string().min(1).max(100).optional().describe('Plugin display name. Required to create a plugin; an update keeps the current name.'),
  source: z.string().min(1).max(512 * 1024).optional().describe('Complete JavaScript or TypeScript plugin source. To change an existing plugin, prefer edits.'),
  edits: z.array(z.object({
    find: z.string().min(1).max(64 * 1024).describe('Exact text in the current source; must occur exactly once.'),
    replace: z.string().max(64 * 1024),
  }).strict()).min(1).max(50).optional().describe('Source mode with pluginId: find/replace edits applied in order to the current source, instead of sending the whole source.'),
  scriptType: z.enum(['script', 'action']).optional().describe('script runs independently; action must export async function main(bot, settings, args = []). Required to create a plugin.'),
  language: z.enum(['js', 'ts']).optional().describe('Source language. Defaults to js.'),
  description: z.string().max(500).optional().describe('Optional short plugin description.'),
  pluginId: optionsPluginId.optional(),
  optionSchema: pluginOptionSchemaArgument.optional(),
  profileKey: profileKeyInput.optional(),
  values: z.record(z.string(), z.unknown()).optional().describe('Saved option values keyed by option id. Required by options mode.'),
  replace: z.boolean().optional().describe('In options mode, replace all saved values instead of merging. Defaults to false.'),
  preset: z.string().min(1).max(60).optional().describe('In options mode, write to this preset (id or name). A new name creates the preset from the Default values.'),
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

export const MOVE_ACTION_MAP: Record<string, string> = {
  movement: 'botMovement',
  look: 'botLook',
  pathfind: 'botPathfind',
  stop_pathfinding: 'botStopPathfinding',
  clear_movement: 'botClearMovement',
  join_gamemode: 'botJoinGamemode',
  respawn: 'botRespawn',
};

export const INTERACTION_ACTION_MAP: Record<string, string> = {
  break_block: 'botBreakBlock',
  place_block: 'botPlaceBlock',
  activate_item: 'botActivateItem',
  swing_arm: 'botSwingArm',
  attack_nearest: 'botAttackNearest',
  interact_nearest: 'botInteractNearest',
  eat: 'botEat',
};

export const INVENTORY_ACTION_MAP: Record<string, string> = {
  set_hotbar: 'botSetHotbar',
  drop_held_item: 'botDropHeldItem',
  equip_item: 'botEquipItem',
  open_inventory: 'botOpenInventory',
  close_window: 'botCloseWindow',
  window_click: 'botWindowClick',
  transfer_items: 'botTransferItems',
};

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
    // Observation & State Tools
    // ---------------------------------------------------------------------------
    read(
      'get_jnbot_context',
      'Get JNbot context',
      'Start here. List permitted profiles (with the server name to use when talking to the user and its gamemodes), account counts, active bots, and running plugins. To find a stored alt before joining it, call this tool with that profileKey and accountQuery (for example, "Zola"); it returns bounded matching account names only. Use a returned profileKey/account pair with join_bot.',
      jnbotContextSchema,
      (args, requestClient) => {
        const profileKey = args.profileKey as string | undefined;
        if (profileKey) manager.runtimeFor(requestClient, profileKey);
        return manager.getBotBridge().context(
          profileKey ? [profileKey] : manager.allowedProfiles(requestClient),
          args.accountQuery as string | undefined,
        ).map((profile) => ({ ...profile, ...manager.contextNotes(profile.profileKey) }));
      },
    ),

    read(
      'get_bot_state',
      'Get bot state',
      'Read one active bot’s live state: connection, health, food, oxygen, position, orientation, gamemode, held item, selected slot, and window status. Include chat, inventory, players, or recent events (kicks, deaths, disconnects, errors, opened windows) only when requested.',
      z.object({
        ...targetSchema,
        include: z.array(z.enum(['chat', 'inventory', 'players', 'events'])).max(4).optional().describe('Optional extra data. chat returns up to 100 recent entries; inventory returns window slots; players returns up to 100 tab-list players with total and truncated; events returns up to 100 recent lifecycle events.'),
        since: z.string().max(20).optional().describe('Only return chat entries and events after this cursor (from a previous response).'),
      }).strict(),
      (args, requestClient) => manager.readState(requestClient, manager.target(args), args.include as string[] | undefined, args.since as string | undefined),
    ),

    read(
      'wait_for_event',
      'Wait for bot event',
      'Wait up to 25 seconds for the next event on one active bot instead of polling. Returns the event data, or timedOut: true. Use match to wait for specific chat text (for example a server reply) or kick reason.',
      z.object({
        ...targetSchema,
        event: z.enum(['chat', 'window', 'inventory', 'gamemode', 'health', 'death', 'spawn', 'kicked', 'disconnect']),
        match: z.string().max(200).optional().describe('Only resolve when the chat message or reason contains this text, or matches /regex/i.'),
        timeoutMs: z.number().int().min(100).max(25_000).optional().describe('Defaults to 25000.'),
      }).strict(),
      (args, requestClient) => {
        manager.assertProfile(requestClient, String(args.profileKey));
        const { profileKey: _p, account: _a, ...input } = args;
        return manager.getBotBridge().wait(manager.target(args), input);
      },
    ),

    read(
      'diagnose_run',
      'Diagnose a stuck plugin or bot',
      'Use first when a plugin or bot is stuck, does nothing or fails. Give runId (from get_jnbot_context), pluginId (also works after the run ended), or account (one bot). Returns what each bot is doing (connection, health, whether and how long it stood still, pathfinding, open menu with its items, server prompts, recent chat and kicks/deaths), the plugin\'s recent logs and crashes with the code around the failing line, its current settings, whether its code is editable, and hints.',
      z.object({
        profileKey: profileKeyInput,
        runId: z.number().int().positive().optional(),
        pluginId: z.string().regex(/^[a-z0-9]+$/i).optional(),
        account: z.string().min(1).max(64).optional(),
      }).strict().superRefine((value, ctx) => {
        if (!value.runId && !value.pluginId && !value.account)
          ctx.addIssue({ code: 'custom', path: ['runId'], message: 'Provide runId, pluginId or account.' });
      }),
      (args, requestClient) => manager.diagnose(requestClient, args),
    ),

    read(
      'get_notes',
      'Get notes',
      'Read the notes saved about one profile\'s server in earlier conversations (get_jnbot_context shows them shortened). query filters by text.',
      z.object({ profileKey: profileKeyInput, query: z.string().max(100).optional() }).strict(),
      (args, requestClient) => manager.getNotes(requestClient, args),
    ),

    {
      name: 'save_note',
      title: 'Save note',
      description: 'Remember a fact about a profile\'s server for later conversations: a command, warp or menu layout, what gets alts kicked, a preference of the user. Saving a key that exists replaces it; empty text deletes it. Never save passwords or keys.',
      pack: 'observe',
      schema: z.object({
        profileKey: profileKeyInput,
        key: z.string().trim().min(1).max(MAX_NOTE_KEY).describe('Short topic, like "sell command" or "kit menu".'),
        text: z.string().max(MAX_NOTE_TEXT).describe('The fact, in a sentence or two. Empty deletes the note.'),
      }).strict(),
      handler: (args, requestClient) => manager.saveNote(requestClient, args),
    },

    read(
      'inspect_world',
      'Inspect world',
      'Inspect only loaded world data around one active bot. Use nearby_entities for entities, block_at for one position, or find_blocks for matching loaded blocks.',
      inspectWorldSchema,
      (args, requestClient) => manager.inspectWorld(requestClient, args),
    ),

    // ---------------------------------------------------------------------------
    // Operations Tool
    // ---------------------------------------------------------------------------
    {
      name: 'get_operation',
      title: 'Get operation',
      description: 'Read one asynchronous write operation created by this client. Returns its status, result or error, and pollAfterMs. Poll pending, queued, running, or awaiting_approval operations instead of resubmitting.',
      readOnly: true,
      schema: z.object({ operationId: z.string().uuid().describe('Operation ID returned by a write tool.') }).strict(),
      handler: (args) => {
        const operation = manager.getOperations().get(client.id, String(args.operationId));
        if (!operation) throw new Error('Operation not found.');
        return operation;
      },
    },

    // ---------------------------------------------------------------------------
    // Bot Control & Interaction Tools
    // ---------------------------------------------------------------------------
    write(
      'join_bot',
      'Join bot',
      'Idempotently start or reuse a logical bot for a profile account. Returns an operation immediately; poll get_operation until terminal.',
      'control',
      z.object({
        ...targetSchema,
        version: z.string().max(30).optional().describe('Minecraft version. Defaults to the profile/default version.'),
        login: z.boolean().optional().describe('Whether to perform the normal server login flow. Defaults to true.'),
        gamemode: z.string().max(80).optional().describe('Optional gamemode to join after connecting.'),
        requestKey,
      }).strict(),
      (args) => manager.submit(
        client,
        'join_bot',
        'control',
        manager.target(args),
        args,
        () => manager.getBotBridge().joinLogical(client.id, manager.target(args), manager.joinInput(args)),
      ),
    ),

    write(
      'leave_bot',
      'Leave bot',
      'Disconnect one or more active bots. Returns an operation immediately; poll get_operation until terminal.',
      'control',
      z.object({ ...multiTargetSchema, requestKey }).strict().superRefine(requireAccount),
      (args) => manager.actionOperation(client, 'leave_bot', args, 'botLeave'),
    ),

    write(
      'send_bot_chat',
      'Send bot chat',
      'Send a Minecraft chat message or slash command from one or more active bots. Returns an operation immediately; poll get_operation until terminal.',
      'control',
      z.object({
        ...multiTargetSchema,
        message: z.string().min(1).max(256).describe('Chat text or slash command to send.'),
        requestKey,
      }).strict().superRefine(requireAccount),
      (args) => manager.actionOperation(client, 'send_bot_chat', args, 'botChat', { message: args.message }),
    ),

    write(
      'move_bot',
      'Move bot',
      'Control one active bot’s movement. input for movement: { movement: forward|back|left|right, state: boolean, duration?: milliseconds, jump?: boolean, sprint?: boolean, sneak?: boolean }. look requires { yaw, pitch, mode?: absolute|relative } in degrees. pathfind requires { x, y, z, radius?: blocks }. join_gamemode requires { gamemode }. stop_pathfinding, clear_movement, and respawn need no input. Returns an operation immediately; poll get_operation until terminal.',
      'control',
      z.object({
        ...targetSchema,
        action: z.enum(['movement', 'look', 'pathfind', 'stop_pathfinding', 'clear_movement', 'join_gamemode', 'respawn']).describe('The movement operation to perform.'),
        input: z.record(z.string(), z.unknown()).optional().describe('Action parameters described in this tool. Omit for stop_pathfinding, clear_movement, and respawn.'),
        requestKey,
      }).strict(),
      (args) => manager.actionOperation(
        client,
        'move_bot',
        args,
        manager.moveAction(String(args.action)),
        (args.input as Record<string, unknown>) ?? {},
      ),
    ),

    write(
      'interact_with_world',
      'Interact with world',
      'Interact with the world through one active bot. input for break_block is { x, y, z }; place_block is { x, y, z, face?: up|down|north|south|east|west }; activate_item is { ticks?: number }; swing_arm is { hand?: left|right }; attack_nearest and interact_nearest accept { entityName?: string, maxDistance?: number }; eat needs no input. Returns an operation immediately; poll get_operation until terminal.',
      'control',
      z.object({
        ...targetSchema,
        action: z.enum(['break_block', 'place_block', 'activate_item', 'swing_arm', 'attack_nearest', 'interact_nearest', 'eat']).describe('The world interaction to perform.'),
        input: z.record(z.string(), z.unknown()).optional().describe('Action parameters described in this tool.'),
        requestKey,
      }).strict(),
      (args) => manager.actionOperation(
        client,
        'interact_with_world',
        args,
        manager.interactionAction(String(args.action)),
        (args.input as Record<string, unknown>) ?? {},
      ),
    ),

    write(
      'manage_inventory',
      'Manage inventory',
      'Manage an active bot’s inventory and open window. input for set_hotbar is { slot: 1–9 }; drop_held_item is { entireStack?: boolean }; equip_item is { itemName, destination: hand|head|torso|legs|feet|off-hand }; window_click is { slotId: number|string, button?: number, mode?: number }; transfer_items is { mode: trade|gift|window, username?: string } and requires username for trade or gift. open_inventory and close_window need no input. Returns an operation immediately; poll get_operation until terminal.',
      'control',
      z.object({
        ...targetSchema,
        action: z.enum(['set_hotbar', 'drop_held_item', 'equip_item', 'open_inventory', 'close_window', 'window_click', 'transfer_items']).describe('The inventory operation to perform.'),
        input: z.record(z.string(), z.unknown()).optional().describe('Action parameters described in this tool.'),
        requestKey,
      }).strict(),
      (args) => manager.actionOperation(
        client,
        'manage_inventory',
        args,
        manager.inventoryAction(String(args.action)),
        (args.input as Record<string, unknown>) ?? {},
      ),
    ),

    // ---------------------------------------------------------------------------
    // Code & Scripting Tools
    // ---------------------------------------------------------------------------
    write(
      'run_bot_script',
      'Run bot script',
      'Run approved one-shot JavaScript against one active logical bot. Use only for short, targeted tasks; plugin code belongs in save_plugin. Returns an operation immediately; poll get_operation until terminal.',
      'code',
      z.object({
        ...targetSchema,
        purpose: z.string().min(1).max(240).describe('Human-readable purpose used for approval and audit.'),
        code: z.string().min(1).max(16 * 1024).describe('One-shot JavaScript executed against the selected bot.'),
        timeoutMs: z.number().int().min(1_000).max(120_000).optional().describe('Execution timeout in milliseconds. Defaults to 60000.'),
        requestKey,
      }).strict(),
      (args) => manager.submit(
        client,
        'run_bot_script',
        'code',
        manager.target(args),
        args,
        () => manager.getBotBridge().script(manager.target(args), String(args.code), Number(args.timeoutMs) || 60_000),
      ),
    ),

    // ---------------------------------------------------------------------------
    // Plugin Tools
    // ---------------------------------------------------------------------------
    {
      name: 'list_plugins',
      title: 'List plugins',
      description: 'List installed plugins available to one permitted profile. Returns plugin summaries and IDs for get_plugin, save_plugin, and run_plugin.',
      pack: 'plugins',
      readOnly: true,
      schema: z.object({ profileKey: profileKeyInput }).strict(),
      handler: (args, requestClient) => {
        manager.runtimeFor(requestClient, String(args.profileKey));
        return manager.getMacros().toList();
      },
    },

    {
      name: 'get_plugin',
      title: 'Get plugin',
      description: 'Read plugin source, one profile’s option values and presets, available actions, triggers and chains, or the authoring guide. Use authoring before save_plugin. Mode determines required inputs shown in the schema.',
      pack: 'plugins',
      readOnly: true,
      schema: getPluginSchema,
      handler: (args, requestClient) => manager.getPlugin(requestClient, args),
    },

    write(
      'save_plugin',
      'Save plugin',
      'Create or update a plugin/action, its option schema, or one profile’s stored option values. Use source mode with name, source, and scriptType to create; to update, give pluginId with edits (find/replace on the current source) or the full source. An update keeps the name, type and option schema you leave out. Every save can be undone with revert_change. Prefer a native optionSchema array; JSON text is accepted. Returns an operation immediately; poll get_operation until terminal.',
      'plugins',
      savePluginSchema,
      (args) => manager.savePlugin(client, args),
    ),

    write(
      'run_plugin',
      'Run plugin',
      'Start a normal plugin or chain (pluginId chain:<id>) in a profile, or run an action plugin against one or more active bots. mode run needs profileKey/pluginId and its result has the runId; mode action also needs account or accounts. Returns an operation immediately; poll get_operation until terminal.',
      'plugins',
      z.object({
        mode: z.enum(['run', 'action']).describe('run starts a normal plugin or chain; action invokes an action plugin on active bots.'),
        pluginId: runnablePluginId,
        profileKey: profileKeyInput,
        account: z.string().max(64).optional().describe('Action mode: active bot account name.'),
        accounts: multiTargetSchema.accounts,
        args: z.array(z.unknown()).max(50).optional().describe('Optional positional arguments passed only to an action plugin.'),
        preset: presetInput.describe('Run with this preset (id or name) instead of the selected one.'),
        optionOverrides: z.record(z.string(), z.unknown()).optional().describe('Optional option values applied only to this run; saved settings are not changed.'),
        requestKey,
      }).strict(),
      (args) => manager.runPlugin(client, args),
    ),

    // ---------------------------------------------------------------------------
    // Triggers & Chains (listed by get_plugin mode "automations")
    // ---------------------------------------------------------------------------
    write(
      'save_automation',
      'Save automation',
      `Create, update (include its id) or delete one automation in a profile. Read get_plugin mode "automations" first for the current ones and their ids.
- trigger: "when <event> happens on <bots>, run <actions>". Event ids are in triggerEvents.
- chain: runs action plugins (get_plugin mode "actions") one after another on every selected alt. Optional setup code (JavaScript) runs for each alt before the steps, with chain, bot and options in scope; it can set step options (chain.setOptions), skip or add steps, jump (chain.goTo), skip the alt or stop, or patch a step's tasks. See the ChainAPI in get_jnbot_reference section "pluginApi". Optional config gives the chain its own options (same format as a plugin optionSchema); setup code reads them as options, and their values are set with save_plugin mode "options" and pluginId chain:<id>. Omitted setup/config keep the current ones; null removes them.
- cooldown: edit a plugin's cooldown (rename, change how long it lasts, set when it is ready, restart it, turn auto-run on or off, set option overrides). Plugins create cooldowns; they cannot be created here.
- schedule: run a plugin or chain at a set time, once or repeating.
Returns an operation immediately; poll get_operation until terminal.`,
      'plugins',
      z.object({
        profileKey: profileKeyInput,
        kind: z.enum(['trigger', 'chain', 'cooldown', 'schedule']),
        trigger: triggerSchema.optional().describe('kind trigger: the full trigger.'),
        chain: z.object({
          id: z.string().max(40).optional().describe('Existing chain id to update. Omit to create.'),
          name: z.string().min(1).max(80),
          steps: z.array(chainStepSchema).min(1).max(50),
          options: z.object({
            gamemode: z.string().max(80).optional().describe('Gamemode to join first; one of the profile gamemodes from get_jnbot_context.'),
            description: z.string().max(300).optional(),
            altRange: z.tuple([z.string().nullable(), z.string().nullable()]).optional().describe('[first alt, last alt] by account name; null = from the start / to the end.'),
            withTags: z.array(z.string()).optional().describe('Only alts with these tag ids (altTags in get_plugin mode "automations"), in that order.'),
            ignoreAlts: z.array(z.string()).optional().describe('Account names to skip.'),
            withRanks: z.boolean().optional().describe('Only alts that have a rank.'),
            withGkits: z.boolean().optional().describe('Only alts that have a gkit.'),
          }).strict().optional().describe('Run settings: which gamemode and which alts. Omitted = every alt.'),
          setup: z.string().max(64 * 1024).nullable().optional().describe('JavaScript run for each alt before the steps; chain, bot and options are in scope, await and return work.'),
          config: pluginOptionSchemaArgument.nullable().optional().describe('The chain\'s own options, like a plugin optionSchema.'),
        }).strict().optional().describe('kind chain: the full chain (steps and options replace the current ones).'),
        cooldown: cooldownSchema.optional().describe('kind cooldown: the fields to change.'),
        schedule: scheduleSchema.optional().describe('kind schedule: the schedule, or the fields to change when id is given.'),
        deleteId: z.string().max(40).optional().describe('Delete the automation of this kind with this id instead of saving. Always confirm with the user first.'),
        requestKey,
      }).strict().superRefine((value, ctx) => {
        if (!value.deleteId && !value[value.kind]) missingForMode(ctx, value.kind, value.kind);
      }),
      (args) => manager.saveAutomation(client, args),
    ),

    // ---------------------------------------------------------------------------
    // Execution Run Inspection & Control
    // ---------------------------------------------------------------------------
    read(
      'get_run',
      'Get run',
      'Read one plugin run’s status. Set logs to true to include that plugin\'s bounded, redacted logs. To find out why a run is stuck or failing, use diagnose_run.',
      z.object({
        profileKey: profileKeyInput,
        runId: z.number().int().positive().describe('Run ID returned by get_jnbot_context or run_plugin.'),
        logs: z.boolean().optional().describe('Include redacted log entries. Defaults to false.'),
        limit: z.number().int().min(1).max(500).optional().describe('Maximum log entries when logs is true. Defaults to 200.'),
      }).strict(),
      (args) => manager.getRun(client, args),
    ),

    write(
      'stop_run',
      'Stop run',
      'Stop one active plugin run in a profile. Returns an operation immediately; poll get_operation until terminal.',
      'plugins',
      z.object({
        profileKey: profileKeyInput,
        runId: z.number().int().positive().describe('Active run ID to stop.'),
        requestKey,
      }).strict(),
      (args) => manager.stopRun(client, args),
    ),

    // ---------------------------------------------------------------------------
    // Change History
    // ---------------------------------------------------------------------------
    {
      name: 'list_changes',
      title: 'List changes',
      description: 'What assistants changed recently (plugins, plugin settings, triggers, chains, cooldowns, schedules), newest first, with a changeId for revert_change.',
      pack: 'plugins',
      readOnly: true,
      schema: z.object({ limit: z.number().int().min(1).max(100).optional().describe('Defaults to 20.') }).strict(),
      handler: (args, requestClient) => manager.listChanges(requestClient, args),
    },

    write(
      'revert_change',
      'Undo change',
      'Undo one change from list_changes: put back what it replaced, or remove what it created. Fails when the same things were changed again since; only pass force after the user agrees to lose those newer changes. Undoing a created plugin deletes it, so confirm with the user first. Returns an operation immediately; poll get_operation until terminal.',
      'plugins',
      z.object({
        changeId: z.string().uuid(),
        force: z.boolean().optional(),
        requestKey,
      }).strict(),
      (args) => manager.revertChange(client, args),
    ),

    // ---------------------------------------------------------------------------
    // Documentation & Reference Tools
    // ---------------------------------------------------------------------------
    read(
      'get_jnbot_reference',
      'Get JNbot reference section',
      'Fetch one complete generated JNbot reference section: `authoring` (guide), `examples` (complete example plugins), `declarePlugin` (require(\'jnbot\') exports such as Bot, BotMachine, join) or an API section. Use it when the authoring guide lacks a detail; do not guess undocumented members.',
      z.object({
        section: z.enum(JNBOT_REFERENCE_SECTION_IDS).describe(`Reference section to return: ${JNBOT_REFERENCE_SECTION_IDS.join(', ')}.`),
      }).strict(),
      (args) => manager.getReference(String(args.section)),
    ),

    // ---------------------------------------------------------------------------
    // Builder Tools
    // ---------------------------------------------------------------------------
    read(
      'get_builder_guide',
      'Get builder guide',
      'The BuildSpec format for build_structure: part types (shapes, organic tubes and blobs, pixel and voxel art, text, terrain, trees, furnished buildings, groups), copies, materials, design rules and complete example specs. Read it before the first build_structure call.',
      z.object({}).strict(),
      () => builderGuide(),
    ),
    {
      name: 'build_structure',
      title: 'Build structure',
      description: 'Turn a BuildSpec into a Minecraft build: anything from statues and pixel art to furnished buildings. Returns validation errors, or size, block count, warnings and text views (top plan, elevations, optional layer plans; one letter per block with a key) to check the result; adjust the spec and call again to iterate. Opens the build in JNbot\'s Builder page unless open is false; export saves a .litematic/.schem file in the JNbot data folder.',
      pack: 'observe',
      schema: z.object({
        spec: z.record(z.string(), z.unknown()).describe('BuildSpec JSON object (see get_builder_guide).'),
        open: z.boolean().optional().describe('Show it in the Builder page (default true).'),
        views: z.array(z.enum(['top', 'south', 'north', 'east', 'west'])).max(5).optional().describe('Text views to return (default top and south).'),
        layers: z.array(z.number().int().min(0).max(400)).max(4).optional().describe('Y levels (from the bottom of the build) to return as plans, e.g. to check a floor or a hollow shape.'),
        export: z.enum(['litematic', 'schem']).optional().describe('Also save a schematic file and return its path.'),
      }).strict(),
      handler: (args) => buildStructure(args as BuildToolArgs, (spec) => manager.openBuild(spec)),
    },
  ];

  return tools.filter((tool) => isPackPermitted(client.permissions, tool.pack));
}
