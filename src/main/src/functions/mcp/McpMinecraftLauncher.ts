import type ScriptHandler from '../ScriptHandler';
import { McpInputError } from '../../../../common/mcp';
import type { LaunchMinecraftOptions } from '../../types';
import { selectedInstallation } from '../../../../common/launcher';

export class McpMinecraftLauncher {
  constructor(private readonly scriptHandler: ScriptHandler) {}

  private get manager() {
    return this.scriptHandler.minecraftManager;
  }

  private installationId(id?: string) {
    return id ?? selectedInstallation(this.manager.launcherSettings).id;
  }

  status() {
    const instances = this.scriptHandler.minecraftInstances.list();
    const clients = this.scriptHandler.minecraftBridgeManager.getClients();
    const lastCrash = this.manager.getLastCrash();
    return {
      launcher: this.manager.launcherSettings,
      instances: Object.values(instances),
      connectedClients: clients.map((c) => ({
        clientId: c.clientId,
        username: c.username,
        mcVersion: c.mcVersion,
      })),
      ...(lastCrash.instanceId ? { lastCrashInstanceId: lastCrash.instanceId } : {}),
    };
  }

  async versions() {
    const list = await this.scriptHandler.minecraftManager.getMinecraftVersions();
    return {
      versions: list.map((v) => ({
        id: v.id,
        type: v.type,
        releaseDate: v.releaseDate,
      })),
    };
  }

  mods(installationId?: string) {
    return this.manager.listInstallationMods(this.installationId(installationId));
  }

  async searchMods(args: { query: string; version?: string; type?: 'mod' | 'modpack'; limit?: number }) {
    const facets: string[][] = [[`project_type:${args.type ?? 'mod'}`], ['categories:fabric']];
    if (args.version) facets.push([`versions:${args.version}`]);
    const res = await this.scriptHandler.minecraftManager.searchMod({
      query: args.query,
      facets: JSON.stringify(facets),
      limit: Math.min(args.limit ?? 10, 25),
    });
    return {
      total: res.total_hits,
      hits: (res.hits ?? []).map((h) => ({
        projectId: h.project_id,
        slug: h.slug,
        title: h.title,
        description: h.description,
        downloads: h.downloads,
        versions: h.versions?.slice(-5),
      })),
    };
  }

  installMod(args: { modId: string; installationId?: string; type?: 'mod' | 'modpack'; isProject?: boolean }) {
    return this.manager.addInstallationMod({
      installationId: this.installationId(args.installationId),
      modId: args.modId,
      type: args.type ?? 'mod',
      isProject: args.isProject ?? true,
    });
  }

  removeMod(args: { modId: string; installationId?: string; type?: 'mod' | 'modpack' }) {
    return this.manager.removeInstallationMod({
      installationId: this.installationId(args.installationId),
      modId: args.modId,
      type: args.type ?? 'mod',
    });
  }

  /** Picks the alt and installation to play, and edits that installation's version or memory. */
  configure(options: { installationId?: string; username?: string; version?: string; ram?: number }) {
    const launcher = this.manager.launcherSettings;
    const id = this.installationId(options.installationId);
    if (!launcher.installations.some((i) => i.id === id)) {
      throw new McpInputError('Unknown installationId; see status.', { field: 'installationId' });
    }
    const next = {
      ...launcher,
      selected: id,
      ...(options.username !== undefined ? { username: options.username } : {}),
      installations: launcher.installations.map((i) =>
        i.id === id
          ? {
              ...i,
              ...(options.version !== undefined ? { version: options.version } : {}),
              ...(options.ram !== undefined ? { maxMemoryMB: options.ram } : {}),
            }
          : i,
      ),
    };
    this.scriptHandler.settings.updateShared({ launcherOptions: next }, true);
    return { launcher: next };
  }

  launch(
    options: Partial<Pick<LaunchMinecraftOptions, 'installationId' | 'username' | 'version'>>,
    profile?: { profileId: number; profileKey: string },
  ) {
    if (!options.username && !this.manager.launcherSettings.username) {
      throw new McpInputError('Provide username (an alt name) to launch Minecraft.', { field: 'username' });
    }
    return this.manager.launchMinecraft(options as LaunchMinecraftOptions, profile);
  }

  async stop(instanceId: string, profileId: number) {
    const stopped = await this.scriptHandler.minecraftManager.stopMinecraft(instanceId, profileId);
    return { instanceId, stopped };
  }

  crashReport(instanceId?: string, limit = 80) {
    const { instanceId: crashInstanceId, crash } = this.scriptHandler.minecraftManager.getLastCrash(instanceId);
    const targetId = instanceId ?? crashInstanceId ?? Object.values(this.scriptHandler.minecraftInstances.list()).at(-1)?.instanceId;
    const logs = targetId ? this.scriptHandler.minecraftManager.getLaunchLogs(targetId) : null;
    const entries = logs?.entries?.slice(-Math.min(limit, 200)) ?? [];
    return {
      instanceId: targetId ?? null,
      crash: crash ?? null,
      truncated: logs?.truncated ?? false,
      logs: entries.map((e) => ({ type: e.type, message: e.message })),
    };
  }
}
