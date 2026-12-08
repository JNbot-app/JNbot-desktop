import { storedPluginSettings } from '../../../common/chains';
import { tickReminders } from '../../../common/cooldowns';
import { selectedPresetId } from '../../../common/pluginPresets';
import type Settings_ from './Settings';

/** The part of a profile runtime the scheduler works on. */
export type ScheduledRuntime = {
  readonly profileId: number;
  readonly profileKey: string;
  readonly activeScripts: { getScriptsByScriptId(pluginId: string): { presetId: string; stop(): unknown }[] };
};

export type CooldownSchedulerDeps = {
  settings: Pick<Settings_, 'getProfileSettings' | 'updateProfileSettings'>;
  isDisallowed(profileId: number, pluginId: string): boolean;
  run(profileId: number, pluginId: string, options?: Record<string, any>): Promise<boolean>;
};

/** How often cooldowns are checked. */
const TICK_MS = 10_000;

/**
 * Runs the plugins of due cooldowns and schedules. Each tick reads the live
 * settings, persists the consumed occurrences first and then starts the
 * runs, so a failed run is never retried. Option overrides apply per run.
 */
export default class CooldownScheduler {
  private readonly lastTickAt = new Map<number, number>();
  private readonly timers = new Map<number, ReturnType<typeof setInterval>>();

  constructor(private readonly deps: CooldownSchedulerDeps) {}

  start(runtime: ScheduledRuntime, now = Date.now()): void {
    if (this.timers.has(runtime.profileId)) return;
    this.lastTickAt.set(runtime.profileId, now);
    this.timers.set(
      runtime.profileId,
      setInterval(() => this.tick(runtime), TICK_MS),
    );
  }

  stop(): void {
    this.timers.forEach(clearInterval);
    this.timers.clear();
  }

  tick(runtime: ScheduledRuntime, now = Date.now()): void {
    const { profileId, profileKey } = runtime;
    const previousTickAt = this.lastTickAt.get(profileId) ?? now;
    this.lastTickAt.set(profileId, now);
    const { reminders, scripts } = this.deps.settings.getProfileSettings(profileKey) ?? {};
    if (!reminders?.length) return;

    const { next, fired, changed } = tickReminders(reminders, now, previousTickAt);
    if (!changed) return;
    this.deps.settings.updateProfileSettings(profileKey, { path: ['reminders'], value: next });

    for (const reminder of fired) {
      if (this.deps.isDisallowed(profileId, reminder.pluginId)) continue;
      // Instances of the plugin running other presets are left alone.
      const presetId = selectedPresetId(
        storedPluginSettings(scripts, reminder.pluginId),
        reminder.options,
      );
      runtime.activeScripts
        .getScriptsByScriptId(reminder.pluginId)
        .filter((script) => script.presetId === presetId)
        .forEach((script) => script.stop());
      this.deps.run(profileId, reminder.pluginId, reminder.options).catch((error) =>
        console.error('[CooldownScheduler] Scheduled run failed:', reminder.pluginId, error),
      );
    }
  }
}
