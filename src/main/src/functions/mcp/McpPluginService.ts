import { randomUUID } from 'crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { MacroInfo } from '../../types';
import type ScriptHandler from '../ScriptHandler';
import {
  isSensitivePluginOption,
  validatePluginOptionSchema,
  type PluginOptionSchema,
} from '../../../../common/pluginOptions';
import {
  DEFAULT_PRESET,
  PRESET_OPTION,
  PRESETS_KEY,
  findPresetId,
  pluginPresets,
  presetValues,
  selectedPresetId,
} from '../../../../common/pluginPresets';
import {
  TRIGGER_ACTION_TYPES,
  TRIGGER_EVENTS,
  newTrigger,
  triggerProblem,
  type Trigger,
} from '../../../../common/triggers';
import { chainIdFromPluginId, chainInfo, chainPluginId, chainReadyAt, storedPluginSettings, type ChainStep } from '../../../../common/chains';
import {
  MINUTE,
  formatInterval,
  reminderDueAt,
  scheduleError,
  scheduleLabel,
  type Reminder,
  type ScriptCooldown,
  type ScriptSchedule,
} from '../../../../common/cooldowns';
import { McpInputError } from '../../../../common/mcp';
import { diffSettings, setSettingsEntry, type SettingsChange } from './McpChanges';

/** The user's local time as `YYYY-MM-DDTHH:mm`, the format the tools accept back. */
const localTime = (ms: number) => {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Parses a local time (`2026-11-23T09:00`) given by the AI. */
const parseLocalTime = (value: unknown, field: string) => {
  const ms = new Date(String(value)).getTime();
  if (!Number.isFinite(ms))
    throw new McpInputError(`${field} is not a valid date and time.`, {
      field,
      correction: 'Use the user\'s local time like 2026-11-23T09:00.',
    });
  return ms;
};

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

export class McpPluginService {
  /** Collects the settings entries changed inside `captureSettingsChanges`. */
  private readonly capture = new AsyncLocalStorage<SettingsChange[]>();

  constructor(private readonly scriptHandler: ScriptHandler) {}

  getOptions(profileId: number, pluginId: string, preset?: string) {
    const profileKey = this.scriptHandler.getRuntime(profileId).profileKey;
    const info = this.plugin(pluginId, profileKey);
    const settings = this.scriptHandler.settings.getProfileSettings(profileKey);
    const stored = storedPluginSettings(settings.scripts, pluginId);
    const presetId = preset ? findPresetId(stored, preset) : DEFAULT_PRESET;
    if (!presetId) throw new Error(`Unknown preset: ${preset}`);
    const values = presetValues(stored, presetId);
    const sensitiveOptionIds = this.sensitiveOptionIds(info.config ?? []);
    for (const id of sensitiveOptionIds) delete values[id];
    const schema = JSON.parse(
      JSON.stringify(info.config ?? []),
    ) as PluginOptionSchema;
    for (const section of schema)
      for (const option of section.options)
        if (sensitiveOptionIds.has(option.id)) delete option.defaultValue;
    return {
      pluginId,
      profileKey,
      scriptType: info.scriptType,
      schema,
      preset: presetId,
      presets: [
        { id: DEFAULT_PRESET, name: 'Default' },
        ...Object.entries(pluginPresets(stored)).map(([id, { name }]) => ({ id, name })),
      ],
      selectedPreset: selectedPresetId(stored),
      values,
      redactedOptionIds: [...sensitiveOptionIds],
    };
  }

  updateOptions(
    profileId: number,
    pluginId: string,
    values: Record<string, unknown>,
    replace = false,
    preset?: string,
  ) {
    const profileKey = this.scriptHandler.getRuntime(profileId).profileKey;
    const info = this.plugin(pluginId, profileKey);
    const optionIds = new Set(
      (info.config ?? []).flatMap((section) =>
        section.options.map((option) => option.id),
      ),
    );
    const sensitiveOptionIds = this.sensitiveOptionIds(info.config ?? []);
    for (const key of Object.keys(values)) {
      this.assertSafeKey(key);
      if (!optionIds.has(key)) throw new Error(`Unknown plugin option: ${key}`);
      if (sensitiveOptionIds.has(key))
        throw new Error(
          `Sensitive plugin option cannot be changed by AI: ${key}`,
        );
    }
    const settings = this.scriptHandler.settings.getProfileSettings(profileKey);
    const stored = structuredClone(storedPluginSettings(settings.scripts, pluginId) ?? {});
    let presetId = preset ? findPresetId(stored, preset) : DEFAULT_PRESET;
    // An unknown preset name creates that preset from the Default values.
    if (!presetId) {
      presetId = Math.random().toString(36).slice(2, 10);
      (stored[PRESETS_KEY] ??= {})[presetId] = {
        name: preset!.slice(0, 60),
        values: presetValues(stored, DEFAULT_PRESET),
      };
    }
    const keep = (key: string) =>
      sensitiveOptionIds.has(key) || key === PRESET_OPTION || key === PRESETS_KEY;
    const current: Record<string, unknown> =
      presetId === DEFAULT_PRESET ? stored : stored[PRESETS_KEY][presetId].values;
    if (replace)
      for (const key of Object.keys(current)) if (!keep(key)) delete current[key];
    Object.assign(current, values);
    this.writeSettings(profileKey, (draft) => {
      draft.scripts = { ...draft.scripts, [chainIdFromPluginId(pluginId) ?? pluginId]: stored };
    });
    return this.getOptions(profileId, pluginId, presetId);
  }

  // ---------------------------------------------------------------------------
  // Triggers, chains, cooldowns & schedules (stored per profile in its settings)
  // ---------------------------------------------------------------------------

  async getAutomations(profileId: number) {
    const profileKey = this.scriptHandler.getRuntime(profileId).profileKey;
    const settings = this.scriptHandler.settings.getProfileSettings(profileKey);
    const scripts = settings.scripts ?? {};
    const reminders: Reminder[] = settings.reminders ?? [];
    const now = Date.now();
    const names = new Map<string, string>();
    for (const id of new Set(reminders.map((r) => r.pluginId)))
      names.set(id, (await this.scriptHandler.plugins.info(profileId, id))?.name ?? id);
    const due = (ms: number) => ({ at: localTime(ms), in: ms <= now ? 'now' : formatInterval(ms - now) });
    return {
      now: localTime(now),
      triggers: settings.triggers ?? [],
      chains: Object.values(scripts.chains ?? {}).map((chain: any) => {
        const readyAt = chainReadyAt(chain, reminders);
        return {
          id: chain.id,
          pluginId: chainPluginId(chain.id),
          steps: chain.chains,
          options: { ...chain.options, ...scripts[chain.id] },
          setup: chain.setup,
          config: chain.config,
          ...(readyAt ? { ready: due(readyAt) } : {}),
        };
      }),
      cooldowns: reminders.filter((r): r is ScriptCooldown => r.kind !== 'schedule').map((c) => ({
        id: c.id,
        name: c.name,
        pluginId: c.pluginId,
        pluginName: names.get(c.pluginId),
        lasts: formatInterval(c.cooldown),
        durationMinutes: Math.round(c.cooldown / MINUTE),
        ready: due(reminderDueAt(c)),
        autoRun: Boolean(c.autoStart),
        options: c.options,
      })),
      schedules: reminders.filter((r): r is ScriptSchedule => r.kind === 'schedule').map((s) => ({
        id: s.id,
        name: s.name,
        pluginId: s.pluginId,
        pluginName: names.get(s.pluginId),
        nextRun: due(s.nextRunAt),
        repeat: s.repeat ?? null,
        repeatLabel: scheduleLabel(s.repeat),
        enabled: Boolean(s.autoStart),
        options: s.options,
      })),
      altTags: (settings.altTags ?? []).map((tag: { id: string; name: string; alts: string[] }) => ({
        id: tag.id,
        name: tag.name,
        altCount: tag.alts.length,
      })),
      triggerEvents: TRIGGER_EVENTS,
      triggerActionTypes: TRIGGER_ACTION_TYPES,
    };
  }

  /** Edit or remove a cooldown. Cooldowns are created by the plugins themselves. */
  saveCooldown(profileKey: string, input: Record<string, unknown>, remove = false) {
    const id = String(input.id ?? '');
    const reminders: Reminder[] = this.scriptHandler.settings.getProfileSettings(profileKey).reminders ?? [];
    const current = reminders.find((r): r is ScriptCooldown => r.id === id && r.kind !== 'schedule');
    if (!current)
      throw new McpInputError(`No cooldown with id "${id}".`, {
        field: 'id',
        correction: 'Use a cooldown id from get_plugin mode "automations".',
      });
    let next: ScriptCooldown | undefined;
    if (!remove) {
      const cooldown = input.durationMinutes !== undefined ? Number(input.durationMinutes) * MINUTE : current.cooldown;
      const readyAt = input.restart
        ? Date.now() + cooldown
        : input.readyAt !== undefined
          ? parseLocalTime(input.readyAt, 'readyAt')
          : reminderDueAt(current);
      const options = input.options as Record<string, unknown> | undefined;
      next = {
        ...current,
        name: input.name !== undefined ? String(input.name) : current.name,
        cooldown,
        time: readyAt - cooldown,
        autoStart: input.autoRun !== undefined ? Boolean(input.autoRun) : current.autoStart,
        ...(options !== undefined
          ? { options: Object.keys(options).length ? options : undefined, optionsEdited: true }
          : {}),
      };
    }
    this.writeSettings(profileKey, (draft) => {
      draft.reminders = (draft.reminders ?? [])
        .map((r: Reminder) => (r.id === id ? next : r))
        .filter(Boolean);
    });
    return remove ? { deleted: id } : { id, name: next!.name, readyAt: localTime(reminderDueAt(next!)), autoRun: Boolean(next!.autoStart) };
  }

  /** Create, update or remove a schedule: run a plugin or chain at a time, optionally repeating. */
  async saveSchedule(profileId: number, input: Record<string, unknown>, remove = false) {
    const profileKey = this.scriptHandler.getRuntime(profileId).profileKey;
    const reminders: Reminder[] = this.scriptHandler.settings.getProfileSettings(profileKey).reminders ?? [];
    const id = String(input.id ?? '');
    const current = id ? reminders.find((r): r is ScriptSchedule => r.id === id && r.kind === 'schedule') : undefined;
    if (id && !current)
      throw new McpInputError(`No schedule with id "${id}".`, {
        field: 'id',
        correction: 'Use a schedule id from get_plugin mode "automations", or omit id to create one.',
      });
    if (remove) {
      this.writeSettings(profileKey, (draft) => {
        draft.reminders = (draft.reminders ?? []).filter((r: Reminder) => r.id !== id);
      });
      return { deleted: id };
    }
    const repeat = input.repeat === undefined ? current?.repeat : (input.repeat as ScriptSchedule['repeat'] | null) ?? undefined;
    const schedule: ScriptSchedule = {
      id: current?.id ?? randomUUID(),
      kind: 'schedule',
      name: String(input.name ?? current?.name ?? ''),
      pluginId: String(input.pluginId ?? current?.pluginId ?? ''),
      nextRunAt: input.runAt !== undefined ? parseLocalTime(input.runAt, 'runAt') : current?.nextRunAt ?? 0,
      repeat,
      autoStart: input.enabled !== undefined ? Boolean(input.enabled) : current?.autoStart ?? true,
      options: input.options !== undefined ? (input.options as Record<string, unknown>) : current?.options,
    };
    if (!(await this.scriptHandler.plugins.info(profileId, schedule.pluginId)))
      throw new McpInputError(`Unknown plugin or chain: ${schedule.pluginId || '(none)'}`, {
        field: 'pluginId',
        correction: 'Use a pluginId from get_plugin mode "list", or chain:<id> from get_plugin mode "automations".',
      });
    const problem = scheduleError(schedule);
    if (problem) throw new McpInputError(problem, { field: 'schedule' });
    this.writeSettings(profileKey, (draft) => {
      const list: Reminder[] = draft.reminders ?? [];
      const index = list.findIndex((r) => r.id === schedule.id);
      if (index < 0) list.push(schedule);
      else list[index] = schedule;
      draft.reminders = list;
    });
    return {
      id: schedule.id,
      name: schedule.name,
      nextRun: localTime(schedule.nextRunAt),
      repeat: scheduleLabel(schedule.repeat),
      enabled: schedule.autoStart,
    };
  }

  saveTrigger(profileKey: string, input: Record<string, unknown>, remove = false) {
    const id = String(input.id ?? '') || Math.random().toString(36).slice(2, 10);
    const trigger = remove ? undefined : newTrigger(id, input as Partial<Trigger>);
    const problem = trigger && triggerProblem(trigger);
    if (problem) throw new McpInputError(problem, { field: 'trigger' });
    this.writeSettings(profileKey, (draft) => {
      const others = (draft.triggers ?? []).filter((t: Trigger) => t.id !== id);
      const index = (draft.triggers ?? []).findIndex((t: Trigger) => t.id === id);
      if (trigger) others.splice(index < 0 ? others.length : index, 0, trigger);
      draft.triggers = others;
    });
    return remove ? { deleted: id } : trigger;
  }

  async saveChain(profileId: number, input: Record<string, unknown>, remove = false) {
    const profileKey = this.scriptHandler.getRuntime(profileId).profileKey;
    const id = String(input.id ?? '') || Math.random().toString(36).slice(2, 10);
    if (remove) {
      this.writeSettings(profileKey, (draft) => {
        delete draft.scripts?.chains?.[id];
        delete draft.scripts?.[id];
      });
      return { deleted: id };
    }
    const actions = new Set((await this.scriptHandler.plugins.uiActions(profileId)).map((a) => a.pluginId));
    const steps = (input.steps as ChainStep[] | undefined) ?? [];
    if (!steps.length) throw new McpInputError('A chain needs at least one step.', { field: 'steps' });
    const stepIds = new Set(steps.map((step, index) => String(step.id ?? index + 1)));
    const validNext = (next?: string) =>
      !next || ['next', 'nextAlt', 'retryAlt', 'stop'].includes(next) ||
      (next.startsWith('step:') && stepIds.has(next.slice(5)));
    const chainSteps = steps.map((step, index) => {
      if (!actions.has(step.scriptId))
        throw new McpInputError(`Step ${index + 1} uses an unknown action: ${step.scriptId}`, {
          field: 'steps',
          correction: 'Use an action pluginId from get_plugin mode "actions".',
        });
      if (!validNext(step.onSuccess) || !validNext(step.onFail))
        throw new McpInputError(`Step ${index + 1} has an invalid onSuccess/onFail.`, { field: 'steps' });
      return { ...step, id: String(step.id ?? index + 1), name: step.name || step.scriptId };
    });
    const options = { gamemode: '', ...(input.options as object), name: String(input.name ?? 'Chain') };
    const existing = this.scriptHandler.settings.getProfileSettings(profileKey).scripts?.chains?.[id];
    // Omitted setup/config keep what the chain has; null or '' removes them.
    const setup = input.setup === undefined ? existing?.setup : (input.setup as string | null)?.trim() ? String(input.setup) : undefined;
    if (setup) {
      try {
        new AsyncFunction('chain', 'bot', 'options', setup);
      } catch (error) {
        throw new McpInputError(`The setup code does not compile: ${(error as Error).message}`, {
          field: 'setup',
          correction: 'Fix the JavaScript and save the chain again.',
        });
      }
    }
    const config = input.config === undefined
      ? existing?.config
      : input.config === null ? undefined : validatePluginOptionSchema(input.config);
    this.writeSettings(profileKey, (draft) => {
      draft.scripts ??= {};
      draft.scripts.chains = {
        ...draft.scripts.chains,
        [id]: { id, name: options.name, chains: chainSteps, ...(setup ? { setup } : {}), ...(config?.length ? { config } : {}) },
      };
      draft.scripts[id] = options;
    });
    return { id, pluginId: chainPluginId(id), steps: chainSteps, options, setup, config };
  }

  private writeSettings(profileKey: string, update: (draft: any) => void) {
    const before = this.scriptHandler.settings.getProfileSettings(profileKey);
    const draft = structuredClone(before);
    update(draft);
    const changes = this.capture.getStore();
    if (changes)
      for (const change of diffSettings(before, draft)) {
        const key = change.path.join('\0');
        const earlier = changes.find((entry) => entry.path.join('\0') === key);
        if (earlier) earlier.after = change.after;
        else changes.push(change);
      }
    this.scriptHandler.settings.replaceProfileSettings(profileKey, draft);
  }

  async captureSettingsChanges<T>(run: () => Promise<T>) {
    const changes: SettingsChange[] = [];
    const result = await this.capture.run(changes, run);
    return { result, changes };
  }

  profileSettings(profileKey: string) {
    return this.scriptHandler.settings.getProfileSettings(profileKey);
  }

  restoreSettings(profileKey: string, changes: SettingsChange[]) {
    this.writeSettings(profileKey, (draft) => {
      for (const { path, before } of changes) setSettingsEntry(draft, path, structuredClone(before));
    });
  }

  updateSchema(pluginId: string, schema: unknown): PluginOptionSchema {
    const info = this.plugin(pluginId);
    const validated = validatePluginOptionSchema(schema);
    this.scriptHandler.macros.saveInfo({ ...info, config: validated });
    this.scriptHandler.macros.invalidateLocalCache();
    return validated;
  }

  /** Turn a UI extension (profileUi) on or off for one profile. Works on read-only profiles too. */
  setExtensionEnabled(profileKey: string, pluginId: string, enabled: boolean) {
    if (!/^[a-z0-9]+$/i.test(pluginId))
      throw new McpInputError('Invalid plugin id.', { field: 'pluginId' });
    const data = this.scriptHandler.settings.JNdata?.data?.[profileKey];
    const isOwn = Boolean(data?.profileUiActions?.some((script) => script.pluginId === pluginId));
    const info = this.scriptHandler.macros.readPluginInfo(pluginId);
    if (!isOwn && !info)
      throw new McpInputError(`Unknown UI extension: ${pluginId}`, {
        field: 'pluginId',
        correction: 'Use a profileUi pluginId from get_plugin mode "list" or get_profile.',
      });
    if (!isOwn && info!.scriptType !== 'profileUi')
      throw new McpInputError('Only UI extension plugins (scriptType "profileUi") can be turned on or off.', {
        field: 'pluginId',
      });
    if (enabled && data?.disallowedPlugins?.includes(pluginId))
      throw new McpInputError('This UI extension is disallowed on this profile.', { field: 'pluginId' });
    this.writeSettings(profileKey, (draft) => {
      draft.pluginData = {
        ...draft.pluginData,
        [pluginId]: {
          ...draft.pluginData?.[pluginId],
          pinned: Boolean(draft.pluginData?.[pluginId]?.pinned),
          extension: enabled,
        },
      };
    });
    return { pluginId, profileKey, enabled };
  }

  /** An installed plugin, or a chain (`chain:<id>`, needs its profile) with its own options. */
  private plugin(pluginId: string, profileKey?: string): MacroInfo {
    const chainId = chainIdFromPluginId(pluginId);
    if (chainId && profileKey) {
      const chain = this.scriptHandler.settings.getProfileSettings(profileKey).scripts?.chains?.[chainId];
      if (!chain) throw new Error('Chain not found.');
      return chainInfo(chain) as MacroInfo;
    }
    if (!/^[a-z0-9]+$/i.test(pluginId)) throw new Error('Invalid plugin id.');
    const info = this.scriptHandler.macros.readPluginInfo(pluginId);
    if (!info) throw new Error('Plugin not found.');
    return info;
  }

  private sensitiveOptionIds(schema: PluginOptionSchema): Set<string> {
    return new Set(
      schema.flatMap((section) =>
        section.options
          .filter((option) => isSensitivePluginOption(option))
          .map((option) => option.id),
      ),
    );
  }

  private assertSafeKey(key: string): void {
    if (key === '__proto__' || key === 'prototype' || key === 'constructor')
      throw new Error('Invalid plugin option key.');
  }
}

export default McpPluginService;
