import type { IMcClient } from './types/McClientApi';

/** The `IMcClient` methods that are a single request to the JNbot mod. */
export type McClientMethod = Exclude<keyof IMcClient, 'id' | 'request' | 'waitFor' | 'on'>;

type Params = (arg: any) => unknown;
/** Request name, how the method argument becomes its params, and how its result is read. */
type Method = readonly [rpc: string, params?: Params, result?: (response: any) => unknown];

const none: Params = () => undefined;
/** The argument itself, `{}` when it is missing. */
const pass: Params = (arg) => arg ?? {};
const wrap = (key: string): Params => (value) => ({ [key]: value });
const optional = (key: string): Params => (value) => (value ? { [key]: value } : {});
const toVoid = () => undefined;

/** Every typed Minecraft client method and the mod request it sends. */
export const MC_CLIENT_METHODS: Record<McClientMethod, Method> = {
  chat: ['mc.chat', wrap('message'), toVoid],
  setMovement: ['mc.input.setMovement', pass, toVoid],
  setKey: ['mc.input.setKey', pass, toVoid],
  look: ['mc.input.look', ({ yaw, pitch, mode = 'absolute' }: { yaw?: number; pitch?: number; mode?: string } = {}) => ({ mode, yaw, pitch }), toVoid],
  smoothLook: ['mc.input.smoothLook', pass],
  smoothLookAt: ['mc.input.smoothLookAt', pass],
  stopSmoothLook: ['mc.input.stopSmoothLook', optional('taskId')],
  smoothLookStatus: ['mc.input.smoothLookStatus'],
  click: ['mc.input.click', (button = 'left') => ({ button }), toVoid],
  clickSlot: ['mc.inventory.clickSlot', pass, toVoid],
  closeWindow: ['mc.inventory.closeWindow', none, toVoid],
  setHotbarSlot: ['mc.inventory.setHotbarSlot', wrap('slot'), toVoid],
  getInventory: ['mc.inventory.getItems'],
  getCurrentWindow: ['mc.getCurrentWindow'],
  findInventoryItems: ['mc.inventory.find', pass],
  countInventoryItem: ['mc.inventory.count', wrap('matching'), (r: any) => r.count],
  moveInventorySlot: ['mc.inventory.move', pass],
  swapInventorySlots: ['mc.inventory.swap', pass],
  quickMoveInventorySlot: ['mc.inventory.quickMove', wrap('slot')],
  transferInventory: ['mc.inventory.transferMatching', pass],
  getCurrentPosition: ['mc.getPosition'],
  getHealth: ['mc.getHealth'],
  getExperience: ['mc.player.experience'],
  getHeldItems: ['mc.player.heldItems'],
  getStatusEffects: ['mc.player.effects'],
  getPlayerState: ['mc.player.state'],
  swingArm: ['mc.player.swingArm', pass, toVoid],
  dropItem: ['mc.player.dropItem', pass, toVoid],
  dig: ['mc.player.dig', pass],
  stopDig: ['mc.player.stopDig', none, toVoid],
  placeBlock: ['mc.player.placeBlock', pass],
  activateBlock: ['mc.player.activateBlock', pass],
  useOnLooked: ['mc.player.useOnLooked', pass],
  equip: ['mc.player.equip', pass],
  sleep: ['mc.player.sleep'],
  wake: ['mc.player.wake'],
  lookAt: ['mc.player.lookAt', pass],
  useItem: ['mc.player.useItem', pass],
  releaseUseItem: ['mc.player.releaseUseItem'],
  swapHands: ['mc.player.swapHands'],
  respawn: ['mc.player.respawn'],
  attackEntity: ['mc.entity.attack', pass],
  useEntity: ['mc.entity.use', pass],
  getEntityById: ['mc.entity.getById', pass],
  findEntities: ['mc.entity.find', pass],
  nearestEntity: ['mc.entity.nearest', pass],
  lookAtEntity: ['mc.entity.lookAt', wrap('id')],
  followEntity: ['mc.entity.follow', pass],
  attackEntityUntilDead: ['mc.entity.attackUntilDead', pass],
  stopTask: ['mc.task.stop', optional('taskId')],
  taskStatus: ['mc.task.status'],
  getNearbyEntities: ['mc.getNearbyEntities', pass],
  getOnlinePlayers: ['mc.getOnlinePlayers'],
  getBlockAt: ['mc.world.blockAt', pass],
  blockAtCursor: ['mc.world.blockAtCursor', pass],
  raycast: ['mc.world.raycast', pass],
  findBlock: ['mc.world.findBlock', pass],
  findBlocks: ['mc.world.findBlocks', pass],
  scanBox: ['mc.world.scan', pass],
  getBlockCube: ['mc.world.cube', pass],
  getColumn: ['mc.world.column', pass],
  getBiome: ['mc.world.biome', pass],
  getLight: ['mc.world.light', pass],
  getWorldInfo: ['mc.world.info'],
  getSignText: ['mc.world.signText', pass],
  watchBlocks: ['mc.world.watch', pass],
  unwatchBlocks: ['mc.world.unwatch', wrap('id')],
  clearBlockWatches: ['mc.world.clearWatches'],
  mineBlock: ['mc.mining.mineBlock', pass],
  mineNearest: ['mc.mining.mineNearest', pass],
  veinMine: ['mc.mining.veinMine', pass],
  stopMining: ['mc.mining.stop', optional('taskId')],
  miningStatus: ['mc.mining.status'],
  goto: ['mc.pathfinder.goto', pass],
  gotoEntity: ['mc.pathfinder.gotoEntity', pass],
  gotoBlock: ['mc.pathfinder.gotoBlock', pass],
  flee: ['mc.pathfinder.flee', pass],
  stopPath: ['mc.pathfinder.stop', optional('taskId'), toVoid],
  pathStatus: ['mc.pathfinder.status'],
  getWindowInfo: ['mc.window.info'],
  setWindowTitle: ['mc.window.setTitle', pass, toVoid],
  setFullscreen: ['mc.window.setFullscreen', pass, toVoid],
  toast: ['mc.hud.toast', pass],
  clearToasts: ['mc.hud.clearToasts', none, toVoid],
  marker: ['mc.hud.marker', pass],
  removeMarker: ['mc.hud.removeMarker', pass, toVoid],
  clearMarkers: ['mc.hud.clearMarkers', none, toVoid],
  beep: ['mc.audio.beep', pass],
  flashWindow: ['mc.window.flash'],
  openUi: ['mc.ui.open', pass],
  closeUi: ['mc.ui.close', optional('id')],
  apiList: ['mc.api.list'],
  apiVersion: ['mc.api.version'],
  apiCapabilities: ['mc.api.capabilities'],
  runSequence: ['mc.automation.batch', wrap('steps'), (r: any) => r.results],
};

export const isMcClientMethod = (name: string): name is McClientMethod =>
  Object.prototype.hasOwnProperty.call(MC_CLIENT_METHODS, name);

/** Sends `method` through `request` the way the mod expects it. */
export async function callMcClientMethod(
  request: (rpc: string, params?: unknown) => Promise<unknown>,
  method: string,
  arg: unknown,
): Promise<unknown> {
  if (!isMcClientMethod(method)) throw new Error(`Unknown Minecraft client method: ${method}`);
  const [rpc, params = none, result] = MC_CLIENT_METHODS[method];
  const response = await request(rpc, params(arg));
  return result ? result(response) : response;
}

/** Polls `probe` until `predicate` holds; rejects after `timeoutMs`. */
export async function waitFor<T>(
  probe: () => Promise<T>,
  predicate: (value: T) => boolean,
  options: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const intervalMs = Math.max(50, options.intervalMs ?? 250);
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const value = await probe();
    if (predicate(value)) return value;
    if (Date.now() >= deadline) throw new Error(`Minecraft waitFor timed out after ${timeoutMs}ms`);
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
