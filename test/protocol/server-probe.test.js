/**
 * The server probe (functions/ServerDetector.ts → workers/serverProbe.ts)
 * against a loopback server with a login plugin and a hotbar gamemode menu.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { Worker } = require('worker_threads');
const mc = require('minecraft-protocol');

const DIST = path.resolve(__dirname, '..', '..', 'release', 'app', 'dist', 'main', 'src', 'workers');
const VERSION = '1.8.8';
const Item = require('prismarine-item')(VERSION);
const registry = require('prismarine-registry')(VERSION);

const named = (name, text) => {
  const item = new Item(registry.itemsByName[name].id, 1);
  item.customName = text;
  return Item.toNotch(item);
};

function startServer() {
  const server = mc.createServer({ 'online-mode': false, version: VERSION, host: '127.0.0.1', port: 0, keepAlive: false });
  const seen = { chat: [] };
  server.on('login', (client) => {
    client.write('login', { entityId: 1, gameMode: 0, dimension: 0, difficulty: 1, maxPlayers: 20, levelType: 'default', reducedDebugInfo: false });
    client.write('position', { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, flags: 0 });
    client.write('chat', { message: JSON.stringify({ text: 'Please /register <password> <password>' }), position: 0 });
    client.write('set_slot', { windowId: 0, slot: 36, item: named('compass', '§a§lServer Selector §7(Right Click)') });
    client.on('chat', ({ message }) => seen.chat.push(message));
    client.on('block_place', () => {
      client.write('open_window', { windowId: 1, inventoryType: 'minecraft:chest', windowTitle: JSON.stringify({ text: 'Game Menu' }), slotCount: 27 });
      const items = Array.from({ length: 63 }, () => Item.toNotch(null));
      items[0] = named('stained_glass_pane', ' ');
      items[11] = named('diamond_sword', '§c» Factions «');
      items[13] = named('grass', '§bSkyblock (1.8-1.21)');
      items[26] = named('barrier', '§cClose');
      client.write('window_items', { windowId: 1, items });
    });
  });
  return new Promise((resolve) => server.on('listening', () => resolve({ server, seen, port: server.socketServer.address().port })));
}

test('finds the gamemodes in the hotbar menu after registering', async () => {
  const { server, seen, port } = await startServer();
  const worker = new Worker(path.join(DIST, 'main.worker.js'), {
    workerData: {
      scriptName: 'serverProbe',
      script: 'serverProbe',
      scriptOptions: {},
      data: { host: '127.0.0.1', port, username: 'Visitor12345', auth: 'offline', versions: ['1.8.9'], fallbackVersion: '1.8.9' },
    },
    env: { MC_DATA_PATH: DIST },
  });
  try {
    let timer;
    const message = await new Promise((resolve, reject) => {
      worker.on('message', (value) => value?.serverProbe && resolve(value));
      worker.once('error', reject);
      timer = setTimeout(() => reject(new Error('probe timed out')), 40_000);
    }).finally(() => clearTimeout(timer));
    assert.equal(message.serverProbe, 'done', message.error);
    assert.deepEqual(message.result, {
      version: '1.8.9',
      registered: true,
      selector: {
        hotbarSlot: 1,
        item: 'Server Selector (Right Click)',
        menu: 'Game Menu',
        items: [{ slot: 11, name: '» Factions «' }, { slot: 13, name: 'Skyblock (1.8-1.21)' }],
      },
    });
    assert.ok(seen.chat.some((line) => /^\/register (\S+) \1$/.test(line)), 'registers with a throwaway password');
  } finally {
    await worker.terminate();
    server.close();
  }
});
