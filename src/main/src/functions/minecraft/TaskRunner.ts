import { createFork, type Task, type TaskContext } from '@xmcl/task';

/** Progress updates are capped to this rate; a download fires thousands. */
const PROGRESS_INTERVAL_MS = 100;
/** A task with no activity for this long is cancelled instead of hanging forever. */
const STALL_TIMEOUT_MS = 2 * 60_000;

export class TaskRunner {
  /**
   * Tasks run per channel. Tasks running at the same time (Java and game
   * files) are reported as one, or the bar jumps between their percentages.
   */
  private readonly tasks = new Map<string, Task<unknown>[]>();
  private lastSent = 0;

  constructor(
    private readonly onProgress: (event: string, data: unknown) => void
  ) {}

  private report(channel: string, latest: Task<unknown>, error?: unknown) {
    let progress = 0;
    let total = 0;
    for (const t of this.tasks.get(channel) ?? []) {
      // Only roots carry a whole download's progress (they sum their children).
      const size = Math.max(0, t.total);
      total += size;
      progress += t.isDone ? size : Math.max(0, t.progress);
    }
    this.onProgress(channel, {
      name: latest.name,
      progress,
      total,
      from: latest.from,
      to: latest.to,
      path: latest.path,
      state: String(latest.state),
      ...(error === undefined
        ? {}
        : { error: (error as Error)?.message ?? String(error) }),
    });
  }

  async run<T>(task: Task<T>, channel: string): Promise<T> {
    const tasks = this.tasks.get(channel) ?? [];
    tasks.push(task);
    this.tasks.set(channel, tasks);

    // Any activity in the task tree shows the download is still alive.
    let stalled = false;
    let watchdog: NodeJS.Timeout | undefined;
    const alive = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        stalled = true;
        task.cancel().catch(() => {});
      }, STALL_TIMEOUT_MS);
    };

    const onActivity = (t: Task<unknown>) => {
      alive();
      const now = Date.now();
      if (t !== task || now - this.lastSent < PROGRESS_INTERVAL_MS) return;
      this.lastSent = now;
      this.report(channel, t);
    };

    const context: TaskContext = {
      fork: createFork(),
      onStart: onActivity,
      onUpdate: onActivity,
      onFailed: (t, error) => t === task && this.report(channel, t, error),
      onSucceed: (t) => (t === task ? this.report(channel, t) : alive()),
    };

    alive();
    try {
      return await task.startAndWait(context);
    } catch (error) {
      if (!stalled) throw error;
      throw new Error(
        `Download made no progress for ${STALL_TIMEOUT_MS / 60_000} minutes. Check your internet connection and try again.`,
      );
    } finally {
      clearTimeout(watchdog);
    }
  }
}
