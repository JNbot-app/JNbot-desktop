import { Worker } from 'worker_threads';
import { app } from 'electron';
import type { DetectedGamemode, DetectServerInput, ServerDetection } from '../../../common/serverDetection';
import type { ServerProbeFindings, ServerProbeMessage, ServerProbeTask } from '../workers/serverProbe';
import { getServerStatus } from './minecraft/pingServer';
import { getMinecraftAuthDir } from './minecraft/minecraftPaths';
import { workerDataPath, workerEntryPath } from './workerPaths';

const PROBE_TIMEOUT = 75_000;
const DEFAULT_VERSION = '1.8.9';

class PremiumServerError extends Error {}

/**
 * Set up a server from its address: a throwaway bot (or the given premium
 * alt) joins, opens the gamemode menu or asks /server, and the findings
 * become gamemodes with join methods for the profile.
 */
export async function detectServer(input: DetectServerInput, versions: string[]): Promise<ServerDetection> {
  const host = typeof input?.host === 'string' ? input.host.trim() : '';
  const port = Number(input?.port);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Enter the server address.');
  const status = await getServerStatus(host, port).catch(() => {
    throw new Error(`Couldn't reach ${host} right now.`);
  });
  const account = typeof input.account === 'string' ? input.account.trim() : '';
  try {
    const findings = await runProbe({
      host,
      port,
      username: account || `Visitor${Math.floor(10_000 + Math.random() * 90_000)}`,
      auth: account ? 'microsoft' : 'offline',
      profilesFolder: account ? getMinecraftAuthDir(app.getPath('userData')) : undefined,
      protocol: status.protocol,
      versions,
      fallbackVersion: versions.includes(DEFAULT_VERSION) ? DEFAULT_VERSION : versions[0],
    });
    return { onlineMode: Boolean(account), version: findings.version, ...describe(findings) };
  } catch (error) {
    if (!(error instanceof PremiumServerError)) throw error;
    return {
      onlineMode: true,
      gamemodes: [],
      needsAccount: true,
      summary: 'Only premium accounts can join this server. Choose a premium alt to look inside.',
    };
  }
}

function describe({ selector, servers }: ServerProbeFindings): Pick<ServerDetection, 'gamemodes' | 'summary'> {
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
  if (selector) {
    const gamemodes = unique(selector.items.map(({ slot, name }) => ({
      name: gamemodeName(name),
      // By name, with the slot to fall back on when the name changes.
      join: { kind: 'selector', hotbarSlot: selector.hotbarSlot, pick: 'name', staticSlot: slot },
    })));
    return { gamemodes, summary: `Found ${count(gamemodes.length, 'gamemode')} in ${selector.menu || selector.item} (hotbar slot ${selector.hotbarSlot}).` };
  }
  if (servers) {
    const gamemodes = unique(servers.map((server) => ({ name: gamemodeName(server), join: { kind: 'command', command: `/server ${server}` } })));
    return { gamemodes, summary: `Found ${count(gamemodes.length, 'server')} with /server.` };
  }
  return { gamemodes: [], summary: 'No gamemode menu found, so bots stay where they join.' };
}

/**
 * "» Factions (1.8+) «" → "Factions". Letters only: selectors match the
 * menu item by its letters (see joinGamemodeBehaviourV3).
 */
export function gamemodeName(text: string): string {
  const main = text.replace(/\(.*?\)|\[.*?\]/g, ' ').split(/[|:•»«\-–—]/).find((part) => /[a-z]/i.test(part)) ?? '';
  return main
    .split(/[^a-z]+/i)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1).toLowerCase())
    .join('')
    .slice(0, 40);
}

function unique(gamemodes: DetectedGamemode[]): DetectedGamemode[] {
  const seen = new Set<string>();
  return gamemodes.filter(({ name }) => name && !seen.has(name.toLowerCase()) && seen.add(name.toLowerCase()));
}

function runProbe(task: ServerProbeTask): Promise<ServerProbeFindings> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerEntryPath(), {
      workerData: { scriptName: 'serverProbe', script: 'serverProbe', data: task, scriptOptions: {} },
      env: { MC_DATA_PATH: workerDataPath() },
    });
    let settled = false;
    const finish = (error?: Error, result?: ServerProbeFindings) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      if (error) reject(error);
      else resolve(result!);
    };
    const timer = setTimeout(() => finish(new Error('Looking around the server took too long.')), PROBE_TIMEOUT);
    worker.on('message', (message: ServerProbeMessage) => {
      if (message?.serverProbe === 'done') finish(undefined, message.result);
      else if (message?.serverProbe === 'error')
        finish(message.premium ? new PremiumServerError(message.error) : new Error(message.error));
    });
    worker.once('error', (error) => finish(error));
    worker.once('exit', () => finish(new Error('The server check stopped unexpectedly.')));
  });
}
