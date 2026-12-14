/** Events a Minecraft client (JNbot mod) can push to subscribers. Shared by main and workers. */
export const MC_CLIENT_EVENT_NAMES = [
  'mc.chat',
  'mc.position',
  'mc.window.open',
  'mc.window.close',
  'mc.window.items',
  'mc.player.forcedTeleport',
  'mc.health.changed',
  'mc.death',
  'mc.respawn',
  'mc.kicked',
  'mc.pathfinder.arrived',
  'mc.pathfinder.failed',
  'mc.entity.spawned',
  'mc.entity.died',
  'mc.entity.despawned',
  'mc.player.stateChanged',
  'mc.player.heldItemChanged',
  'mc.player.effectsChanged',
  'mc.dimension.changed',
  'mc.block.changed',
  'mc.ui.action',
  'mc.task.completed',
  'mc.task.failed',
  'mc.automation.action',
] as const;

export type McClientEventName = (typeof MC_CLIENT_EVENT_NAMES)[number];

export const isMcClientEventName = (value: unknown): value is McClientEventName =>
  typeof value === 'string' && (MC_CLIENT_EVENT_NAMES as readonly string[]).includes(value);
