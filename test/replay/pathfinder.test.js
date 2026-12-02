const assert = require('node:assert/strict');
const test = require('node:test');
const minecraftData = require('minecraft-data');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const createJavaPhysics = require('../../src/main/src/workers/bot/physics/javaPhysics');
const { createMineflayerEngine } = require('./engines/mineflayer');
const { courseJoinPackets } = require('./synthetic');

const VERSION = '1.21.4';

function tick(engine, packets = []) {
  engine.receive(packets.map(([name, params, state = 'play']) => ({ name, params, state })));
  engine.step();
  assert.deepEqual(engine.errors, []);
  return engine.takeSent();
}

// The player moves with the yaw it reports, which turns at most yawSpeed: too slow and it circles around the goal.
test('pathfinder reaches goals with the default turn rate', () => {
  const engine = createMineflayerEngine({ version: VERSION });
  try {
    const data = minecraftData(VERSION);
    let sent = tick(engine, courseJoinPackets(data));
    for (let i = 0; i < 100 && !sent.some((packet) => packet.name === 'player_loaded'); i++) sent = tick(engine);
    const bot = engine.bot;
    const { yawSpeed, pitchSpeed, lookEase } = createJavaPhysics(data, { getBlock: () => null });
    Object.assign(bot.physics, { yawSpeed, pitchSpeed, lookEase, followSprintControl: false });
    bot.loadPlugin(pathfinder);
    bot.pathfinder.setMovements(new Movements(bot));

    for (const [x, y, z] of [[16, 64, 3], [2, 64, 18], [14, 64, 14], [4, 64, 4]]) {
      let reached = false;
      bot.once('goal_reached', () => (reached = true));
      bot.pathfinder.setGoal(new goals.GoalBlock(x, y, z));
      for (let i = 0; i < 150 && !reached; i++) tick(engine);
      assert.ok(reached, `goal ${x},${y},${z} not reached, bot at ${bot.entity.position}`);
    }
  } finally {
    engine.close();
  }
});
