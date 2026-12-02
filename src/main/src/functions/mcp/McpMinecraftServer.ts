import type ScriptHandler from '../ScriptHandler';
import { McpInputError } from '../../../../common/mcp';

export class McpMinecraftServer {
  constructor(private readonly scriptHandler: ScriptHandler) {}

  private get mgr() {
    return this.scriptHandler.minecraftServerManager;
  }

  private async ensureActive() {
    await this.mgr.activate();
  }

  async list() {
    await this.ensureActive();
    return { servers: this.mgr.list() };
  }

  async detail(serverId: string) {
    await this.ensureActive();
    return this.mgr.detail(serverId);
  }

  async logs(serverId: string, limit = 100) {
    await this.ensureActive();
    const lines = this.mgr.consoleLines(serverId);
    const n = Math.min(Math.max(1, limit), 300);
    return { serverId, totalLines: lines.length, lines: lines.slice(-n) };
  }

  async create(args: {
    name: string;
    version: string;
    memoryMB?: number;
    onlineMode?: boolean;
    eulaAccepted?: boolean;
  }) {
    await this.ensureActive();
    if (!args.eulaAccepted) {
      throw new McpInputError('Creating a Minecraft server requires the user to accept the Minecraft EULA (pass eulaAccepted: true after confirming with the user).', { field: 'eulaAccepted' });
    }
    return this.mgr.createDedicated({
      name: args.name,
      version: args.version,
      memoryMB: args.memoryMB,
      onlineMode: args.onlineMode,
      eulaAccepted: true,
    });
  }

  async start(serverId: string) {
    await this.ensureActive();
    await this.mgr.start(serverId);
    return this.mgr.detail(serverId);
  }

  async stop(serverId: string) {
    await this.ensureActive();
    await this.mgr.stop(serverId);
    return this.mgr.detail(serverId);
  }

  async restart(serverId: string) {
    await this.ensureActive();
    await this.mgr.restart(serverId);
    return this.mgr.detail(serverId);
  }

  async remove(serverId: string, deleteFiles = false) {
    await this.ensureActive();
    await this.mgr.remove(serverId, deleteFiles);
    return { removed: true, serverId, deleteFiles };
  }

  async command(serverId: string, command: string) {
    await this.ensureActive();
    this.mgr.consoleCommand(serverId, command);
    return { sent: true, serverId, command };
  }

  async plugins(serverId: string) {
    await this.ensureActive();
    return { serverId, plugins: await this.mgr.plugins(serverId) };
  }

  async searchPlugins(serverId: string, query: string, limit = 10) {
    await this.ensureActive();
    return this.mgr.searchPlugins(serverId, query, 0, Math.min(limit, 25));
  }

  async installPlugin(serverId: string, projectId: string, versionId?: string) {
    await this.ensureActive();
    return this.mgr.installPlugin(serverId, projectId, versionId);
  }

  async removePlugin(serverId: string, projectId: string) {
    await this.ensureActive();
    return this.mgr.removePlugin(serverId, projectId);
  }

  async invite(serverId: string) {
    await this.ensureActive();
    return { serverId, invite: this.mgr.invite(serverId) };
  }

  async joinInvite(invite: string) {
    await this.ensureActive();
    return this.mgr.importInvite(invite);
  }
}
