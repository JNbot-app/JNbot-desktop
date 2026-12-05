import { formatDuration } from './cooldowns';

/** Bot subscription event carrying the running BotMachine's activity. */
export const BOT_ACTIVITY_EVENT = 'activity';

export interface BotActivityTask {
  name: string;
  runs: number;
  /** When it last started (host clock, compare against `now`). */
  lastAt: number;
  /** Average run time in ms. */
  avgMs: number;
  /** A `once` task that already ran. */
  done?: boolean;
  /** What the bot does while this task runs: the task's `activity` (mine, fish, afk…). */
  activity?: string;
  /** Last error; cleared when the task next succeeds. */
  error?: string;
  errorAt?: number;
}

/** A run of the same task, newest first in {@link BotActivitySnapshot.recent}. */
export interface BotActivityStep {
  /** Index into `tasks`. */
  task: number;
  count: number;
  at: number;
}

export interface BotActivitySnapshot {
  /** The machine's `name` option, if set. */
  name?: string;
  /** Host clock when sent, so clients can compute ages without a synced clock. */
  now: number;
  state: 'running' | 'paused' | 'finished';
  startedAt: number;
  /** Index of the task that ran last (-1 before the first one). */
  active: number;
  /** Text set with `machine.setStatus()` during the active task. */
  status?: string;
  /** When a task last finished; a long gap while running means nothing matches. */
  lastRanAt: number;
  tasks: BotActivityTask[];
  recent: BotActivityStep[];
}

/** Warn when no task has matched for this long while running. */
const IDLE_MS = 10_000;
/** Warn when the same task ran this many times in a row. */
const REPEAT_WARN = 25;

/** Short age with second precision below a minute, e.g. "now", "12s", "3m". */
export function formatActivityAge(ms: number): string {
  if (ms < 1000) return 'now';
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s`;
  return formatDuration(ms);
}

export const formatActivityMs = (ms: number) =>
  ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;

/** A running task: it started after the last run finished. */
export const isTaskBusy = (activity: BotActivitySnapshot, index: number) =>
  index === activity.active &&
  (activity.tasks[index]?.lastAt ?? 0) > activity.lastRanAt;

/** Why the machine may be stuck, if it looks like it is. */
export function activityWarning(
  activity: BotActivitySnapshot,
  hostNow: number,
): string | undefined {
  if (activity.state !== 'running') return undefined;
  const latest = activity.recent[0];
  if (latest && latest.count >= REPEAT_WARN)
    return `"${activity.tasks[latest.task]?.name}" ran ${latest.count}× in a row, it may be stuck`;
  const idleFor = hostNow - activity.lastRanAt;
  if (!isTaskBusy(activity, activity.active) && activity.lastRanAt && idleFor > IDLE_MS)
    return `No task has matched for ${formatActivityAge(idleFor)}`;
  return undefined;
}
