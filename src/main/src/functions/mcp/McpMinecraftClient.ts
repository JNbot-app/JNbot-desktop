import type ScriptHandler from '../ScriptHandler';
import type McClient from '../minecraft/bridge/McClient';
import { McpInputError } from '../../../../common/mcp';
import type { McBlockFace, McMovementState, McLookMode } from '../../../../common/types/McClientApi';

export const CLIENT_CONTROL_ACTIONS = [
  'chat',
  'movement',
  'look',
  'look_at',
  'goto',
  'stop_path',
  'dig',
  'stop_dig',
  'place_block',
  'activate_block',
  'click',
  'use_item',
  'drop_item',
  'set_hotbar',
  'equip',
  'click_slot',
  'close_window',
  'attack_entity',
  'use_entity',
  'respawn',
  'stop_task',
  'toast',
  'marker',
  'remove_marker',
  'clear_markers',
] as const;

export type ClientControlAction = (typeof CLIENT_CONTROL_ACTIONS)[number];

export class McpMinecraftClient {
  constructor(private readonly scriptHandler: ScriptHandler) {}

  resolveClientId(clientId?: string): string {
    const clients = this.scriptHandler.minecraftBridgeManager.getClients();
    if (clientId) {
      const exact = clients.find((c) => c.clientId === clientId || c.username?.toLowerCase() === clientId.toLowerCase());
      if (!exact) {
        throw new McpInputError(`Minecraft client "${clientId}" is not connected.`, {
          field: 'clientId',
          available: clients.map((c) => ({ clientId: c.clientId, username: c.username })),
        });
      }
      return exact.clientId;
    }
    if (clients.length === 1) return clients[0].clientId;
    if (clients.length === 0) {
      throw new McpInputError('No live JNbot Minecraft client is connected. Launch Minecraft first with minecraft_launcher.');
    }
    throw new McpInputError('Multiple Minecraft clients are connected; pass clientId.', {
      field: 'clientId',
      available: clients.map((c) => ({ clientId: c.clientId, username: c.username })),
    });
  }

  private client(clientId?: string): { id: string; handle: McClient } {
    const id = this.resolveClientId(clientId);
    return { id, handle: this.scriptHandler.minecraftBridgeManager.getClient(id) };
  }

  list() {
    const clients = this.scriptHandler.minecraftBridgeManager.getClients();
    const sessions = this.scriptHandler.automationService.sessionStatuses();
    return {
      clients: clients.map((c) => ({
        clientId: c.clientId,
        username: c.username,
        mcVersion: c.mcVersion,
      })),
      sessions,
    };
  }

  async state(clientId: string | undefined, include: string[] = []) {
    const { id, handle } = this.client(clientId);
    const has = (k: string) => include.includes(k);
    const [player, world, window, inventory, entities, players, lookingAt, pathStatus, miningStatus] = await Promise.all([
      handle.getPlayerState(),
      handle.getWorldInfo().catch(() => null),
      handle.getCurrentWindow().catch(() => null),
      has('inventory') ? handle.getInventory().catch(() => null) : undefined,
      has('entities') ? handle.getNearbyEntities({ radius: 32, limit: 40 }).catch(() => null) : undefined,
      has('players') ? handle.getOnlinePlayers().catch(() => null) : undefined,
      has('lookingAt') ? handle.raycast({ maxDistance: 8 }).catch(() => null) : undefined,
      has('tasks') ? handle.pathStatus().catch(() => null) : undefined,
      has('tasks') ? handle.miningStatus().catch(() => null) : undefined,
    ]);
    return {
      clientId: id,
      player,
      world,
      window,
      ...(inventory !== undefined ? { inventory } : {}),
      ...(entities !== undefined ? { entities } : {}),
      ...(players !== undefined ? { players } : {}),
      ...(lookingAt !== undefined ? { lookingAt } : {}),
      ...(has('tasks') ? { tasks: { path: pathStatus, mining: miningStatus } } : {}),
    };
  }

  async readInventoryCounts(clientId?: string): Promise<Map<string, number>> {
    const { handle } = this.client(clientId);
    const inv = await handle.getInventory();
    const counts = new Map<string, number>();
    const add = (item?: { id?: string; name?: string; count?: number } | null) => {
      if (!item || !item.count) return;
      const raw = item.id ?? item.name;
      if (!raw) return;
      const name = raw.replace(/^minecraft:/, '');
      counts.set(name, (counts.get(name) ?? 0) + item.count);
    };
    for (const item of inv.items ?? []) add(item as { id?: string; name?: string; count?: number });
    return counts;
  }

  async runAction(clientId: string | undefined, action: ClientControlAction, input: Record<string, unknown> = {}) {
    const { id, handle } = this.client(clientId);
    const num = (k: string, fallback?: number) => {
      const v = input[k];
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (fallback !== undefined) return fallback;
      throw new McpInputError(`${action} requires numeric ${k}.`, { field: k });
    };
    const str = (k: string) => {
      const v = input[k];
      if (typeof v === 'string' && v.length > 0) return v;
      throw new McpInputError(`${action} requires ${k}.`, { field: k });
    };

    switch (action) {
      case 'chat':
        await handle.chat(str('message'));
        return { clientId: id, ok: true };
      case 'movement':
        await handle.setMovement(input as McMovementState);
        return { clientId: id, ok: true };
      case 'look':
        await handle.look({ yaw: num('yaw'), pitch: num('pitch'), mode: input.mode as McLookMode | undefined });
        return { clientId: id, ok: true };
      case 'look_at':
        return { clientId: id, ...(await handle.lookAt({ x: num('x'), y: num('y'), z: num('z') })) };
      case 'goto':
        return { clientId: id, ...(await handle.goto({ x: num('x'), y: num('y'), z: num('z'), arriveRadius: typeof input.range === 'number' ? input.range : undefined })) };
      case 'stop_path':
        await handle.stopPath(typeof input.taskId === 'string' ? input.taskId : undefined);
        return { clientId: id, ok: true };
      case 'dig':
        return { clientId: id, ...(await handle.dig({ x: num('x'), y: num('y'), z: num('z') })) };
      case 'stop_dig':
        await handle.stopDig();
        return { clientId: id, ok: true };
      case 'place_block':
        return { clientId: id, ...(await handle.placeBlock({ x: num('x'), y: num('y'), z: num('z'), face: input.face as McBlockFace | undefined })) };
      case 'activate_block':
        return { clientId: id, ...(await handle.activateBlock({ x: num('x'), y: num('y'), z: num('z') })) };
      case 'click':
        await handle.click(input.button === 'right' ? 'right' : 'left');
        return { clientId: id, ok: true };
      case 'use_item':
        return { clientId: id, ...(await handle.useItem(input as { hand?: 'main' | 'off'; ticks?: number })) };
      case 'drop_item':
        await handle.dropItem({ entireStack: Boolean(input.entireStack) });
        return { clientId: id, ok: true };
      case 'set_hotbar':
        await handle.setHotbarSlot(num('slot'));
        return { clientId: id, ok: true };
      case 'equip':
        return { clientId: id, ...(await handle.equip({ itemId: str('itemName'), destination: (input.destination as 'hand' | 'off-hand' | 'head' | 'chest' | 'legs' | 'feet' | 'hotbar' | undefined) ?? 'hand' })) };
      case 'click_slot':
        await handle.clickSlot({
          slot: num('slot'),
          button: typeof input.button === 'number' ? input.button : undefined,
          actionType: typeof input.action === 'string' ? input.action : undefined,
        });
        return { clientId: id, ok: true };
      case 'close_window':
        await handle.closeWindow();
        return { clientId: id, ok: true };
      case 'attack_entity':
        return { clientId: id, ...(await handle.attackEntity({ id: num('id') })) };
      case 'use_entity':
        return { clientId: id, ...(await handle.useEntity({ id: num('id') })) };
      case 'respawn':
        return { clientId: id, ...(await handle.respawn()) };
      case 'stop_task':
        return { clientId: id, ...(await handle.stopTask(typeof input.taskId === 'string' ? input.taskId : undefined)) };
      case 'toast':
        await handle.toast({ title: str('title'), body: typeof input.body === 'string' ? input.body : undefined });
        return { clientId: id, ok: true };
      case 'marker':
        await handle.marker({
          id: str('id'),
          x: num('x'),
          y: num('y'),
          z: num('z'),
          label: typeof input.label === 'string' ? input.label : undefined,
          color: typeof input.color === 'string' ? input.color : undefined,
        });
        return { clientId: id, ok: true };
      case 'remove_marker':
        await handle.removeMarker({ id: str('id') });
        return { clientId: id, ok: true };
      case 'clear_markers':
        await handle.clearMarkers();
        return { clientId: id, ok: true };
    }
  }

  async startRecording(clientId?: string, pluginId?: string, name?: string) {
    const id = this.resolveClientId(clientId);
    return this.scriptHandler.automationService.startRecording(id, pluginId, name);
  }

  async pauseRecording(clientId?: string) {
    return this.scriptHandler.automationService.pauseRecording(this.resolveClientId(clientId));
  }

  async resumeRecording(clientId?: string) {
    return this.scriptHandler.automationService.resumeRecording(this.resolveClientId(clientId));
  }

  async stopRecording(clientId?: string) {
    const doc = await this.scriptHandler.automationService.stopRecording(this.resolveClientId(clientId));
    return {
      pluginId: doc.id,
      name: doc.name,
      steps: doc.steps.length,
      durationMs: doc.durationMs,
      replayTake: doc.replayTake,
    };
  }

  async startReplay(clientId: string | undefined, pluginId: string, spatialMode: 'absolute' | 'relative' = 'absolute') {
    const id = this.resolveClientId(clientId);
    return this.scriptHandler.automationService.startClientReplay(id, pluginId, {
      spatialMode,
      mode: 'exact',
    });
  }

  async controlSession(sessionId: string, action: 'pause' | 'resume' | 'stop') {
    return this.scriptHandler.automationService.controlSession(sessionId, action);
  }

  async brainStatus(pluginId: string) {
    return this.scriptHandler.automationService.brains.info(pluginId);
  }

  async brainTrain(pluginId: string) {
    return this.scriptHandler.automationService.brains.train(pluginId);
  }
}
