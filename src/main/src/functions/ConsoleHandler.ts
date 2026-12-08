import { shell } from 'electron';
import type { FullLogMessage, LogMessage } from '../types';
import type ScriptHandler from './ScriptHandler';
import fs from 'fs';
import path from 'path';
import Console from './Console';
import { LogStatus } from '../../../common/CommonEnums';
import { logText } from '../../../common/logText';
import { backendMessaging } from '../messaging';
import { portablePath } from './storage/portablePaths';

export type ScriptError = { pluginId: string; script: string; message: string; stack?: string; line?: number; at: number };

class ConsoleHandler {
  private console: Console;

  /** Recent plugin crashes, kept after the run ends and across restarts so they can be debugged. */
  private errors: ScriptError[] = [];
  private readonly errorsFile: string;

  scriptHandler: ScriptHandler;

  constructor(
    scriptHandler: ScriptHandler,
    private readonly profileId: number,
    private readonly profileKey: string,
  ) {
    this.scriptHandler = scriptHandler;
    this.console = new Console(() =>
      this.scriptHandler.settings.getProfileAppSettings(this.profileKey),
    );
    this.errorsFile = portablePath('plugin-errors', `${encodeURIComponent(profileKey)}.json`);
    try {
      this.errors = JSON.parse(fs.readFileSync(this.errorsFile, 'utf8'));
    } catch {
      this.errors = [];
    }
  }

  log(messages: LogMessage[], scriptID: string, scriptName: string) {
    const newLogs = this.console.log(messages, scriptID, scriptName);
    this.emitLogs(newLogs);
  }

  emitLogs(newLogs: FullLogMessage[]) {
    backendMessaging.messenger.publishToProfile(this.profileId, 'LOGS', newLogs)
  }

  getLogs() {
    return {
      scripts: this.scriptHandler.getRuntime(this.profileId).activeScripts.toObject(),
      logs: this.console.get(1000),
    };
  }



  clear(scriptName: string | undefined) {
    this.console.clear(scriptName);
  }

  openLogs() {
    const appSettings = this.scriptHandler.settings.getProfileAppSettings(
      this.profileKey,
    );
    const dir: string = appSettings.logging_dir as string;
    if (!dir?.length)
      return backendMessaging.messenger.publishToProfile(this.profileId, 'snackbar', {
        variant: 'error',
        title: 'No logging directory found',
      });
    if (!fs.existsSync(path.resolve(dir)))
      return backendMessaging.messenger.publishToProfile(this.profileId, 'snackbar', {
        variant: 'error',
        title: 'Incorrect path to logging directory',
      });
    shell.openPath(path.resolve(dir));
  }

  recordError(error: Omit<ScriptError, 'at'>) {
    this.errors.push({ ...error, stack: error.stack?.slice(0, 2_000), at: Date.now() });
    if (this.errors.length > 20) this.errors.shift();
    fs.promises
      .mkdir(path.dirname(this.errorsFile), { recursive: true })
      .then(() => fs.promises.writeFile(this.errorsFile, JSON.stringify(this.errors)))
      .catch(() => {});
  }

  getErrors(pluginId: string): ScriptError[] {
    return this.errors.filter((error) => error.pluginId === pluginId);
  }

  /**
   * Plugins that crashed or logged errors/warnings in the last `withinMs`,
   * newest first, so an assistant can find the failing one without asking.
   */
  recentProblems(withinMs = 24 * 60 * 60_000) {
    const since = Date.now() - withinMs;
    const problems = new Map<string, { pluginId: string; name: string; crashes: number; errors: number; warnings: number; lastAt: number; lastMessage: string }>();
    const note = (pluginId: string, name: string, at: number, message: string, kind: 'crashes' | 'errors' | 'warnings') => {
      const entry = problems.get(pluginId) ?? { pluginId, name, crashes: 0, errors: 0, warnings: 0, lastAt: 0, lastMessage: '' };
      entry[kind]++;
      // A crash explains more than its own "has stopped" log line, an error more than a warning.
      const newer = kind === 'crashes' ? at >= entry.lastAt - 1_000 : at >= entry.lastAt && (kind === 'errors' || !entry.lastMessage);
      if (newer) {
        entry.lastAt = Math.max(at, entry.lastAt);
        entry.lastMessage = message.slice(0, 300);
      }
      problems.set(pluginId, entry);
    };
    for (const [message, level, name, pluginId, at] of this.console.toList())
      if (pluginId && at >= since && (level === LogStatus.ERROR || level === LogStatus.WARN))
        note(pluginId, name, at, logText(message), level === LogStatus.ERROR ? 'errors' : 'warnings');
    for (const error of this.errors)
      if (error.at >= since) note(error.pluginId, error.script, error.at, error.message, 'crashes');
    return [...problems.values()].sort((a, b) => b.lastAt - a.lastAt);
  }

  getAllLogs(): FullLogMessage[] {
    return this.console.toList();
  }

  public getConsole() {
    return this.console.get(20);
  }
}

export default ConsoleHandler;
