import { AbortableTask, task } from '@xmcl/task';
import { TaskRunner } from '../../src/main/src/functions/minecraft/TaskRunner';

/** A download whose progress the test drives by hand. */
class FakeDownload extends AbortableTask<void> {
  private finish = () => {};

  constructor(total: number) {
    super();
    this._total = total;
  }

  protected process() {
    return new Promise<void>((resolve) => {
      this.finish = resolve;
    });
  }

  protected abort() {
    this.finish();
  }

  protected isAbortedError() {
    return false;
  }

  advance(bytes: number) {
    this._progress += bytes;
    this.update(bytes);
  }

  done() {
    this.finish();
  }
}

const root = (download: FakeDownload) =>
  task('root', function () {
    return this.yield(download);
  });

describe('TaskRunner', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('reports concurrent tasks as one progress', async () => {
    const reports: { progress: number; total: number }[] = [];
    const runner = new TaskRunner((_channel, data: any) => reports.push(data));
    const java = new FakeDownload(100);
    const game = new FakeDownload(300);
    const runs = Promise.all([
      runner.run(root(java), 'progress'),
      runner.run(root(game), 'progress'),
    ]);

    await jest.advanceTimersByTimeAsync(200);
    java.advance(100);
    await jest.advanceTimersByTimeAsync(200);
    game.advance(100);
    expect(reports.at(-1)).toMatchObject({ progress: 200, total: 400 });

    java.done();
    game.done();
    await runs;
    expect(reports.at(-1)).toMatchObject({ progress: 400, total: 400 });
  });

  test('fails a task that stops making progress', async () => {
    const runner = new TaskRunner(() => {});
    const download = new FakeDownload(100);
    const run = runner.run(root(download), 'progress').catch((e: Error) => e);

    await jest.advanceTimersByTimeAsync(60_000);
    download.advance(10);
    await jest.advanceTimersByTimeAsync(110_000);
    expect(download.isRunning).toBe(true);

    await jest.advanceTimersByTimeAsync(10_000);
    expect(String(await run)).toContain('made no progress');
  });
});
