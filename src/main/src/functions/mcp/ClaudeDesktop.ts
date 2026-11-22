import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Key of JNbot's entry in Claude Desktop's `mcpServers`. */
const SERVER_NAME = 'jnbot';

/** Claude Desktop keeps its settings here; the folder exists once it has been installed and opened. */
function configDirectory(): string | undefined {
  switch (process.platform) {
    case 'darwin':
      return path.join(os.homedir(), 'Library', 'Application Support', 'Claude');
    case 'win32':
      return process.env.APPDATA && path.join(process.env.APPDATA, 'Claude');
    default:
      return path.join(os.homedir(), '.config', 'Claude');
  }
}

const configPath = () => {
  const directory = configDirectory();
  return directory && path.join(directory, 'claude_desktop_config.json');
};

export const claudeDesktopAvailable = (): boolean => {
  const directory = configDirectory();
  return Boolean(directory && fs.existsSync(directory));
};

/** Only macOS can quit and reopen Claude for the user. */
export const canRestartClaudeDesktop = process.platform === 'darwin';

/** Adds, updates or (without `server`) removes JNbot's local MCP server in Claude Desktop, keeping every other setting. */
export function setClaudeDesktopServer(server?: Record<string, unknown>): void {
  const file = configPath();
  if (!file || !claudeDesktopAvailable()) throw new Error('Claude Desktop is not installed.');

  let config: { mcpServers?: Record<string, unknown> } = {};
  if (fs.existsSync(file)) {
    try {
      config = JSON.parse(fs.readFileSync(file, 'utf8') || '{}');
    } catch {
      throw new Error(`Claude's settings file has an error, so JNbot left it untouched: ${file}`);
    }
  }
  const { [SERVER_NAME]: _previous, ...others } = config.mcpServers ?? {};
  config.mcpServers = server ? { ...others, [SERVER_NAME]: server } : others;
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
}

/** Quits and reopens Claude Desktop so it loads the new server. */
export async function restartClaudeDesktop(): Promise<void> {
  if (!canRestartClaudeDesktop) throw new Error('Quit Claude and open it again.');
  await run('osascript', ['-e', 'quit app "Claude"']).catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  await run('open', ['-a', 'Claude']);
}
