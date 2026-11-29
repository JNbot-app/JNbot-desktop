import type ScriptHandler from '../ScriptHandler';
import { McpInputError } from '../../../../common/mcp';
import type { LaunchMinecraftOptions } from '../../types';

export class McpMinecraftLauncher {
  constructor(private readonly scriptHandler: ScriptHandler) {}

  status() {
    const instances = this.scriptHandler.minecraftInstances.list();
    const clients = this.scriptHandler.minecraftBridgeManager.getClients();
    const options = this.scriptHandler.settings.shared.launcherOptions ?? null;
    const lastCrash = this.scriptHandler.minecraftManager.getLastCrash();
    return {
      options,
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

  mods(version?: string) {
    const v = version || this.scriptHandler.settings.shared.launcherOptions?.version;
    if (!v) throw new McpInputError('Provide version (e.g. "1.21.4").', { field: 'version' });
    return { version: v, ...this.scriptHandler.minecraftManager.listMinecraftMods(v) };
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

  async installMod(args: { modId: string; version: string; type?: 'mod' | 'modpack'; isProject?: boolean; loader?: string }) {
    await this.scriptHandler.minecraftManager.addMinecraftMods({
      modId: args.modId,
      type: args.type ?? 'mod',
      version: args.version,
      isProject: args.isProject ?? true,
      loader: args.loader ?? 'fabric',
    });
    return { installed: true, modId: args.modId, version: args.version, mods: this.scriptHandler.minecraftManager.listMinecraftMods(args.version) };
  }

  async removeMod(args: { modId: string; version: string; type?: 'mod' | 'modpack'; isProject?: boolean; loader?: string }) {
    await this.scriptHandler.minecraftManager.removeMinecraftMod({
      modId: args.modId,
      type: args.type ?? 'mod',
      version: args.version,
      isProject: args.isProject ?? true,
      loader: args.loader ?? 'fabric',
    });
    return { removed: true, modId: args.modId, version: args.version, mods: this.scriptHandler.minecraftManager.listMinecraftMods(args.version) };
  }

  configure(options: Partial<LaunchMinecraftOptions>) {
    const current = this.scriptHandler.settings.shared.launcherOptions ?? {
      gamemode: null,
      username: '',
      version: '1.21.11',
    };
    const next: LaunchMinecraftOptions = { ...current, ...options };
    this.scriptHandler.settings.updateShared({ launcherOptions: next });
    return { options: next };
  }

  async launch(
    options: Partial<LaunchMinecraftOptions>,
    profile?: { profileId: number; profileKey: string },
  ) {
    const current = this.scriptHandler.settings.shared.launcherOptions ?? {
      gamemode: null,
      username: '',
      version: '1.21.11',
    };
    const merged: LaunchMinecraftOptions = { ...current, ...options };
    if (!merged.username) {
      throw new McpInputError('Provide username (an alt name) to launch Minecraft.', { field: 'username' });
    }
    if (!merged.version) {
      throw new McpInputError('Provide version (e.g. "1.21.4") to launch Minecraft.', { field: 'version' });
    }
    return this.scriptHandler.minecraftManager.launchMinecraft(merged, profile);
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
