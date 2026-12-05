import type { Address } from 'common/messaging';
import type { Task } from 'common/types/pluginApi';
import {
  BOT_ACTIVITY_EVENT,
  type BotActivitySnapshot,
  type BotActivityStep,
} from 'common/botActivity';
import type { BotMessenger } from '../../lib/BotMessenger';

/** Coalesce task changes into at most this many updates per second per viewer. */
const FLUSH_MS = 250;
const RECENT_LIMIT = 20;

interface TaskStats {
  runs: number;
  lastAt: number;
  avgMs: number;
  error?: string;
  errorAt?: number;
}

interface Step {
  task: Task<any>;
  count: number;
  at: number;
}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * Tracks what a BotMachine is doing and publishes it to clients viewing the
 * bot. Recording a run only touches a few numbers; snapshots are built and
 * sent on a timer, and only while someone is subscribed.
 */
export default class MachineActivity {
  private readonly stats = new Map<Task<any>, TaskStats>();
  private readonly recent: Step[] = [];
  private current?: Task<any>;
  private status?: string;
  private startedAt = Date.now();
  private lastRanAt = 0;
  private finished = false;
  private dirty = false;

  private messenger?: BotMessenger;
  private timer?: ReturnType<typeof setInterval>;
  private disposers: Array<() => void> = [];

  constructor(
    private readonly tasks: readonly Task<any>[],
    private readonly machine: { readonly paused: boolean; readonly name?: string },
  ) {}

  start(): void {
    this.startedAt = Date.now();
    this.finished = false;
    this.touch();
  }

  /** Records the start of a run; returns its start time for {@link succeed}. */
  begin(task: Task<any>): number {
    const now = Date.now();
    if (task.hidden) return now;
    const stats = this.statsOf(task);
    stats.runs++;
    stats.lastAt = now;
    if (this.current !== task) this.status = undefined;
    this.current = task;

    const last = this.recent[this.recent.length - 1];
    if (last?.task === task) {
      last.count++;
      last.at = now;
    } else {
      this.recent.push({ task, count: 1, at: now });
      if (this.recent.length > RECENT_LIMIT) this.recent.shift();
    }
    this.dirty = true;
    return now;
  }

  succeed(task: Task<any>, startedAt: number): void {
    const now = Date.now();
    this.lastRanAt = now;
    if (task.hidden) return;
    const stats = this.statsOf(task);
    stats.avgMs += (now - startedAt - stats.avgMs) / stats.runs;
    stats.error = undefined;
    this.dirty = true;
  }

  fail(task: Task<any>, error: unknown): void {
    this.lastRanAt = Date.now();
    if (task.hidden) return;
    const stats = this.statsOf(task);
    stats.error = errorMessage(error);
    stats.errorAt = this.lastRanAt;
    this.dirty = true;
  }

  setStatus(text?: string): void {
    this.status = text || undefined;
    this.dirty = true;
  }

  /** Marks the snapshot stale, e.g. after a pause. */
  touch(): void {
    this.dirty = true;
  }

  /** Publishes the final state and stops publishing. */
  finish(): void {
    this.finished = true;
    this.flush(true);
    this.detach();
  }

  /** Publishes through `messenger` (the bot's), replacing a previous bot's. */
  attach(messenger: BotMessenger | undefined): void {
    if (messenger === this.messenger) return;
    this.detach();
    if (!messenger) return;
    this.messenger = messenger;
    this.disposers = [
      messenger.onSubscription(BOT_ACTIVITY_EVENT, () => this.startTimer()),
      messenger.onAdditionalSubscription(BOT_ACTIVITY_EVENT, (address: Address) =>
        messenger.publishTo(BOT_ACTIVITY_EVENT, address, this.snapshot()),
      ),
      messenger.onUnsubscription(BOT_ACTIVITY_EVENT, () => this.stopTimer()),
    ];
    if (messenger.hasSubscribers(BOT_ACTIVITY_EVENT)) this.startTimer();
  }

  private detach(): void {
    this.stopTimer();
    this.disposers.forEach((dispose) => dispose());
    this.disposers = [];
    this.messenger = undefined;
  }

  private startTimer(): void {
    this.stopTimer();
    this.flush(true);
    this.timer = setInterval(() => this.flush(), FLUSH_MS);
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private flush(force = false): void {
    if (!this.messenger?.hasSubscribers(BOT_ACTIVITY_EVENT)) return;
    if (!force && !this.dirty) return;
    this.dirty = false;
    this.messenger.publish(BOT_ACTIVITY_EVENT, this.snapshot());
  }

  private statsOf(task: Task<any>): TaskStats {
    let stats = this.stats.get(task);
    if (!stats) {
      stats = { runs: 0, lastAt: 0, avgMs: 0 };
      this.stats.set(task, stats);
    }
    return stats;
  }

  private snapshot(): BotActivitySnapshot {
    const visible = this.tasks.filter((task) => !task.hidden);
    const recent: BotActivityStep[] = [];
    for (let i = this.recent.length - 1; i >= 0; i--) {
      const { task, count, at } = this.recent[i];
      const index = visible.indexOf(task);
      if (index !== -1) recent.push({ task: index, count, at });
    }

    return {
      name: this.machine.name,
      now: Date.now(),
      state: this.finished ? 'finished' : this.machine.paused ? 'paused' : 'running',
      startedAt: this.startedAt,
      active: this.current ? visible.indexOf(this.current) : -1,
      status: this.status,
      lastRanAt: this.lastRanAt,
      tasks: visible.map((task, index) => {
        const stats = this.stats.get(task);
        return {
          name: task.name || `Task #${index + 1}`,
          runs: stats?.runs ?? 0,
          lastAt: stats?.lastAt ?? 0,
          avgMs: Math.round(stats?.avgMs ?? 0),
          done: task._done || undefined,
          activity: task.activity,
          error: stats?.error,
          errorAt: stats?.error ? stats.errorAt : undefined,
        };
      }),
      recent,
    };
  }
}
